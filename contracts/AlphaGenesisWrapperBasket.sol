// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// AlphaGenesisWrapperBasket (AGW, basket-share version) — written 2026-12-01.
//
// Design (Travis's basket design, 2026-11-25): AGW is a share of a vault
// holding real coins (native ETH + supported ERC20s such as WBTC). One AGW
// is worth its pro-rata share of everything locked:
//
//     AGW value = (USD value of all locked coins) / (AGW in existence)
//
// - Wrapping mints AGW priced at the current share value, using Chainlink
//   USD price feeds. The first deposit prices AGW at $1.
// - Unwrapping burns AGW and pays out a pro-rata slice of EVERY locked
//   asset. Redemption needs no price feed, so it keeps working even if a
//   feed goes stale.
// - Redemption depends only on the AGW balance, never on who wrapped.
//   Transferred or purchased AGW redeems exactly like freshly wrapped AGW.
//   (The claims-model wrapper in AlphaGenesisWrapper.sol cannot do this;
//   it stays the Sepolia plumbing-test contract.)
// - Vault accounting uses tracked locked balances, not raw token balances,
//   so coins sent directly to the contract cannot inflate the share price.
// - Fees pay the owner in coins, not shares: every wrap sends the wrap fee
//   (default 0.5%) of the deposited coin straight to the treasury wallet,
//   and every unwrap sends the unwrap fee (default 0.5%) of each payout
//   coin to the treasury. Fees are owner-settable, capped at 5%. The
//   treasury defaults to the deploying wallet.
// - Owner can pause wrapping/unwrapping in an emergency and can disable
//   deposits per asset; disabling deposits never blocks redemption.
//
// App compatibility: NATIVE_COIN, lockedBalances, totalSupply and balanceOf
// keep their names. userAssetClaims is gone by design; unwrap takes a share
// amount and pays all assets. The app's Wrap screen and signing module need
// updating to the preview functions before this version is deployed.

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/math/Math.sol";

/// @notice Minimal Chainlink AggregatorV3 interface.
interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

contract AlphaGenesisWrapperBasket is ERC20, Ownable, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    // Address(0) represents the native coin (ETH)
    address public constant NATIVE_COIN = address(0);

    uint256 public constant MAX_ASSETS = 10;
    uint256 public constant MAX_FEE_BPS = 500; // 5%
    uint256 public constant MIN_FIRST_DEPOSIT_USD = 1e18; // $1, 18-dec USD
    uint256 private constant BPS = 10_000;

    struct AssetInfo {
        bool listed;
        bool depositsEnabled;
        uint8 decimals;
        IPriceFeed feed;
        uint256 maxStaleness; // seconds a price may age before it is rejected
    }

    mapping(address => AssetInfo) public assets;
    mapping(address => uint256) public lockedBalances;
    address[] public assetList;

    address public treasury;
    uint256 public wrapFeeBps;
    uint256 public unwrapFeeBps;

    event AssetAdded(address indexed asset, address indexed feed, uint256 maxStaleness);
    event DepositsEnabledUpdated(address indexed asset, bool enabled);
    event FeedUpdated(address indexed asset, address indexed feed, uint256 maxStaleness);
    event FeesUpdated(uint256 wrapFeeBps, uint256 unwrapFeeBps);
    event TreasuryUpdated(address indexed treasury);
    event StrayAccounted(address indexed asset, uint256 amount);
    event Wrapped(
        address indexed user,
        address indexed asset,
        uint256 amount,
        uint256 valueUsd,
        uint256 sharesMinted,
        uint256 feeAmount
    );
    event Unwrapped(address indexed user, uint256 sharesBurned);
    event FeePaid(address indexed asset, uint256 amount);

    constructor(address initialOwner)
        ERC20("Alpha Genesis Wrapped", "AGW")
        Ownable(initialOwner)
    {
        treasury = initialOwner;
        // Fees pay the owner from day one: 0.5% on wrap, 0.5% on unwrap,
        // in coins, straight to the treasury wallet. Owner can change
        // them any time (setFees), capped at 5%.
        wrapFeeBps = 50;
        unwrapFeeBps = 50;
    }

    // ------------------------------------------------------------------
    // Owner administration
    // ------------------------------------------------------------------

    /// @notice List a basket asset with its Chainlink USD feed. The feed is
    /// read once here so a broken or stale feed fails fast at setup time.
    function addAsset(address asset, address feed, uint256 maxStaleness) external onlyOwner {
        require(!assets[asset].listed, "Asset already listed");
        require(assetList.length < MAX_ASSETS, "Too many assets");
        require(feed != address(0), "Feed is zero address");
        require(maxStaleness > 0, "Staleness must be > 0");

        uint8 dec = asset == NATIVE_COIN ? 18 : IERC20Metadata(asset).decimals();
        assets[asset] = AssetInfo({
            listed: true,
            depositsEnabled: true,
            decimals: dec,
            feed: IPriceFeed(feed),
            maxStaleness: maxStaleness
        });
        assetList.push(asset);
        priceUsd18(asset); // validates the feed answers fresh and positive
        emit AssetAdded(asset, feed, maxStaleness);
    }

    /// @notice Turn deposits of one asset on or off. Redemption always pays
    /// out every locked asset, enabled or not.
    function setDepositsEnabled(address asset, bool enabled) external onlyOwner {
        require(assets[asset].listed, "Asset not listed");
        assets[asset].depositsEnabled = enabled;
        emit DepositsEnabledUpdated(asset, enabled);
    }

    function setFeed(address asset, address feed, uint256 maxStaleness) external onlyOwner {
        require(assets[asset].listed, "Asset not listed");
        require(feed != address(0), "Feed is zero address");
        require(maxStaleness > 0, "Staleness must be > 0");
        assets[asset].feed = IPriceFeed(feed);
        assets[asset].maxStaleness = maxStaleness;
        priceUsd18(asset);
        emit FeedUpdated(asset, feed, maxStaleness);
    }

    /// @notice Wrap/unwrap fees in basis points (100 = 1%). Capped at 5%.
    function setFees(uint256 newWrapFeeBps, uint256 newUnwrapFeeBps) external onlyOwner {
        require(newWrapFeeBps <= MAX_FEE_BPS && newUnwrapFeeBps <= MAX_FEE_BPS, "Fee too high");
        wrapFeeBps = newWrapFeeBps;
        unwrapFeeBps = newUnwrapFeeBps;
        emit FeesUpdated(newWrapFeeBps, newUnwrapFeeBps);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0), "Treasury is zero address");
        treasury = newTreasury;
        emit TreasuryUpdated(newTreasury);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Move coins sent directly to the contract (outside the wrap
    /// functions, or force-fed native coin) into vault accounting, where
    /// they accrue to all AGW holders pro-rata. This can only add value to
    /// the vault; it cannot pay the owner or anyone else.
    function accountStray(address asset) external onlyOwner {
        require(assets[asset].listed, "Asset not listed");
        uint256 actual = asset == NATIVE_COIN
            ? address(this).balance
            : IERC20(asset).balanceOf(address(this));
        require(actual > lockedBalances[asset], "No stray balance");
        uint256 stray = actual - lockedBalances[asset];
        lockedBalances[asset] = actual;
        emit StrayAccounted(asset, stray);
    }

    // ------------------------------------------------------------------
    // Pricing and valuation
    // ------------------------------------------------------------------

    /// @notice USD price of one whole asset unit, scaled to 18 decimals.
    function priceUsd18(address asset) public view returns (uint256) {
        AssetInfo storage info = assets[asset];
        require(info.listed, "Asset not listed");
        (uint80 roundId, int256 answer, , uint256 updatedAt, uint80 answeredInRound) =
            info.feed.latestRoundData();
        require(answer > 0, "Feed price not positive");
        require(answeredInRound >= roundId, "Feed round incomplete");
        require(block.timestamp - updatedAt <= info.maxStaleness, "Feed price stale");

        uint256 price = uint256(answer);
        uint8 feedDecimals = info.feed.decimals();
        if (feedDecimals < 18) {
            price *= 10 ** (18 - feedDecimals);
        } else if (feedDecimals > 18) {
            price /= 10 ** (feedDecimals - 18);
        }
        return price;
    }

    /// @notice USD value (18-dec) of `amount` smallest units of `asset`.
    function assetValueUsd(address asset, uint256 amount) public view returns (uint256) {
        if (amount == 0) return 0;
        return Math.mulDiv(amount, priceUsd18(asset), 10 ** assets[asset].decimals);
    }

    /// @notice Total USD value (18-dec) of everything locked in the vault.
    function basketValueUsd() public view returns (uint256 total) {
        for (uint256 i = 0; i < assetList.length; i++) {
            address asset = assetList[i];
            total += assetValueUsd(asset, lockedBalances[asset]);
        }
    }

    /// @notice USD value (18-dec) of one AGW. $1 before the first deposit.
    function navPerShare() public view returns (uint256) {
        uint256 supply = totalSupply();
        if (supply == 0) return 1e18;
        return Math.mulDiv(basketValueUsd(), 1e18, supply);
    }

    /// @notice Share of basket value held in one asset, in basis points.
    function compositionBps(address asset) public view returns (uint256) {
        uint256 total = basketValueUsd();
        if (total == 0) return 0;
        return Math.mulDiv(assetValueUsd(asset, lockedBalances[asset]), BPS, total);
    }

    function assetCount() public view returns (uint256) {
        return assetList.length;
    }

    function getAssets() public view returns (address[] memory) {
        return assetList;
    }

    // ------------------------------------------------------------------
    // Wrapping (deposit -> mint shares)
    // ------------------------------------------------------------------

    /// @notice Shares a wrap of `amount` of `asset` would mint right now,
    /// the fee (in asset units) paid to the treasury, and the USD value
    /// that would back the new shares.
    function previewWrap(address asset, uint256 amount)
        public
        view
        returns (uint256 sharesMinted, uint256 feeAmount, uint256 valueUsd)
    {
        feeAmount = Math.mulDiv(amount, wrapFeeBps, BPS);
        valueUsd = assetValueUsd(asset, amount - feeAmount);
        uint256 supply = totalSupply();
        sharesMinted = supply == 0 ? valueUsd : Math.mulDiv(valueUsd, supply, basketValueUsd());
    }

    /// @notice Wrap native coin (ETH) into AGW basket shares.
    function wrapNative() external payable nonReentrant whenNotPaused {
        _wrap(NATIVE_COIN, msg.value);
    }

    /// @notice Wrap a supported ERC20 (e.g. WBTC) into AGW basket shares.
    /// Shares are minted on the amount actually received, so fee-on-transfer
    /// tokens cannot break the accounting.
    function wrapERC20(address token, uint256 amount) external nonReentrant whenNotPaused {
        require(token != NATIVE_COIN, "Use wrapNative");
        require(amount > 0, "Amount must be > 0");
        uint256 balanceBefore = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = IERC20(token).balanceOf(address(this)) - balanceBefore;
        _wrap(token, received);
    }

    function _wrap(address asset, uint256 amount) internal {
        AssetInfo storage info = assets[asset];
        require(info.listed, "Asset not listed");
        require(info.depositsEnabled, "Deposits disabled for asset");
        require(amount > 0, "Amount must be > 0");

        (uint256 sharesMinted, uint256 feeAmount, uint256 valueUsd) = previewWrap(asset, amount);
        if (totalSupply() == 0) {
            require(valueUsd >= MIN_FIRST_DEPOSIT_USD, "First deposit below $1 minimum");
        }
        require(sharesMinted > 0, "Deposit too small");

        lockedBalances[asset] += amount - feeAmount;
        _mint(msg.sender, sharesMinted);
        if (feeAmount > 0) {
            _payOut(asset, treasury, feeAmount);
            emit FeePaid(asset, feeAmount);
        }
        emit Wrapped(msg.sender, asset, amount, valueUsd, sharesMinted, feeAmount);
    }

    function _payOut(address asset, address to, uint256 amount) internal {
        if (asset == NATIVE_COIN) {
            (bool ok, ) = payable(to).call{value: amount}("");
            require(ok, "Native transfer failed");
        } else {
            IERC20(asset).safeTransfer(to, amount);
        }
    }

    /// @notice Plain ETH sent to the contract wraps like wrapNative().
    /// Reverts while paused or when native deposits are disabled, so ETH
    /// is never trapped without shares.
    receive() external payable nonReentrant whenNotPaused {
        _wrap(NATIVE_COIN, msg.value);
    }

    // ------------------------------------------------------------------
    // Unwrapping (burn shares -> pro-rata slice of every asset)
    // ------------------------------------------------------------------

    /// @notice Payouts an unwrap of `shares` would make right now: what the
    /// holder receives per asset, and the fee per asset paid to the treasury.
    function previewUnwrap(uint256 shares)
        public
        view
        returns (address[] memory payoutAssets, uint256[] memory amounts, uint256[] memory feeAmounts)
    {
        uint256 supply = totalSupply();
        payoutAssets = assetList;
        amounts = new uint256[](assetList.length);
        feeAmounts = new uint256[](assetList.length);
        if (supply == 0 || shares == 0) return (payoutAssets, amounts, feeAmounts);
        for (uint256 i = 0; i < assetList.length; i++) {
            uint256 payout = Math.mulDiv(lockedBalances[assetList[i]], shares, supply);
            feeAmounts[i] = Math.mulDiv(payout, unwrapFeeBps, BPS);
            amounts[i] = payout - feeAmounts[i];
        }
    }

    /// @notice Burn AGW and receive a pro-rata slice of every locked asset.
    /// Works for any holder, however the AGW was acquired. Uses no price
    /// feed, so redemption survives oracle outages. The unwrap fee is paid
    /// to the treasury in each payout coin.
    function unwrap(uint256 shares) external nonReentrant whenNotPaused {
        require(shares > 0, "Amount must be > 0");
        require(balanceOf(msg.sender) >= shares, "Insufficient AGW balance");

        (address[] memory payoutAssets, uint256[] memory amounts, uint256[] memory feeAmounts) =
            previewUnwrap(shares);

        bool anyPayout = false;
        for (uint256 i = 0; i < amounts.length; i++) {
            uint256 total = amounts[i] + feeAmounts[i];
            if (total > 0) {
                anyPayout = true;
                lockedBalances[payoutAssets[i]] -= total;
            }
        }
        require(anyPayout, "Redemption too small");

        _burn(msg.sender, shares);

        for (uint256 i = 0; i < amounts.length; i++) {
            if (amounts[i] > 0) {
                _payOut(payoutAssets[i], msg.sender, amounts[i]);
            }
            if (feeAmounts[i] > 0) {
                _payOut(payoutAssets[i], treasury, feeAmounts[i]);
                emit FeePaid(payoutAssets[i], feeAmounts[i]);
            }
        }
        emit Unwrapped(msg.sender, shares);
    }
}
