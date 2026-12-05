// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract AlphaGenesisWrapper is ERC20, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // Address(0) represents native coin (e.g., ETH)
    address public constant NATIVE_COIN = address(0);

    // Tracks which underlying coins/tokens are allowed to be wrapped
    mapping(address => bool) public supportedAssets;

    // Tracks how much of each underlying asset is locked in this contract
    mapping(address => uint256) public lockedBalances;

    // Tracks a user's wrapped balance per underlying asset (for 1:1 redemption)
    mapping(address => mapping(address => uint256)) public userAssetClaims;

    event AssetSupportUpdated(address indexed asset, bool supported);
    event Wrapped(address indexed user, address indexed asset, uint256 amount, uint256 minted);
    event Unwrapped(address indexed user, address indexed asset, uint256 amount, uint256 burned);

    constructor(address initialOwner)
        ERC20("Alpha Genesis Wrapped", "AGW")
        Ownable(initialOwner)
    {
        // Native coin supported by default
        supportedAssets[NATIVE_COIN] = true;
    }

    /// @notice Enable or disable wrapping for a specific coin/token (e.g., WBTC, WETH, or ERC-20)
    function setSupportedAsset(address asset, bool supported) external onlyOwner {
        supportedAssets[asset] = supported;
        emit AssetSupportUpdated(asset, supported);
    }

    /// @notice Wrap native coin (like ETH) into AGW tokens
    function wrapNative() external payable nonReentrant {
        require(supportedAssets[NATIVE_COIN], "Native coin not supported");
        require(msg.value > 0, "Amount must be > 0");

        lockedBalances[NATIVE_COIN] += msg.value;
        userAssetClaims[msg.sender][NATIVE_COIN] += msg.value;

        _mint(msg.sender, msg.value);
        emit Wrapped(msg.sender, NATIVE_COIN, msg.value, msg.value);
    }

    /// @notice Wrap an approved ERC-20 token (like WBTC or WETH) into AGW tokens
    function wrapERC20(address token, uint256 amount) external nonReentrant {
        require(token != NATIVE_COIN, "Use wrapNative");
        require(supportedAssets[token], "Asset not supported");
        require(amount > 0, "Amount must be > 0");

        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);

        lockedBalances[token] += amount;
        userAssetClaims[msg.sender][token] += amount;

        _mint(msg.sender, amount);
        emit Wrapped(msg.sender, token, amount, amount);
    }

    /// @notice Burn AGW tokens to reclaim the underlying asset
    function unwrap(address asset, uint256 amount) external nonReentrant {
        require(amount > 0, "Amount must be > 0");
        require(balanceOf(msg.sender) >= amount, "Insufficient AGW balance");
        require(userAssetClaims[msg.sender][asset] >= amount, "Insufficient claim for asset");
        require(lockedBalances[asset] >= amount, "Insufficient vault liquidity");

        userAssetClaims[msg.sender][asset] -= amount;
        lockedBalances[asset] -= amount;
        _burn(msg.sender, amount);

        if (asset == NATIVE_COIN) {
            (bool ok, ) = payable(msg.sender).call{value: amount}("");
            require(ok, "Native transfer failed");
        } else {
            IERC20(asset).safeTransfer(msg.sender, amount);
        }

        emit Unwrapped(msg.sender, asset, amount, amount);
    }

    receive() external payable {
        if (supportedAssets[NATIVE_COIN] && msg.value > 0) {
            lockedBalances[NATIVE_COIN] += msg.value;
            userAssetClaims[msg.sender][NATIVE_COIN] += msg.value;
            _mint(msg.sender, msg.value);
            emit Wrapped(msg.sender, NATIVE_COIN, msg.value, msg.value);
        }
    }
}
