// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/common/ERC2981.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @title Alpha Genesis Wrapped NFT (AGWNFT)
/// @notice ERC-721 collection whose tier is tied to AGW wrap activity:
///         Bronze (>=1 AGW), Silver (>=10), Gold (>=100), 5D Genesis (>=1000).
/// @dev SOURCE ONLY — this contract is NOT deployed. The app panel
///      (src/components/WrappedNftPanel.tsx) mints simulated demo/testnet
///      NFTs and never sends a blockchain transaction. Deploy to Sepolia
///      testnet first, with test ETH only — never send real ETH to a
///      testnet deployer. Minting starts DISABLED (mintingEnabled = false);
///      only the owner (deployer / Travis) can enable it. Royalty is
///      EIP-2981 configuration (default 5% = 500 bps to the royalty
///      receiver); it is only ever collected if a marketplace honours
///      EIP-2981 on a real deployment. No profit or resale value is promised.
contract AlphaGenesisWrappedNFT is ERC721, ERC2981, Ownable {
    enum Tier {
        Bronze,
        Silver,
        Gold,
        Genesis5D
    }

    uint96 public constant DEFAULT_ROYALTY_BPS = 500; // 5%
    uint96 public constant MAX_ROYALTY_BPS = 1000; // 10% hard cap

    /// @notice Minting gate. Starts false; owner flips it deliberately.
    bool public mintingEnabled;

    uint256 private _nextTokenId = 1;

    mapping(uint256 => Tier) public tokenTier;
    mapping(uint256 => uint256) public tokenWrapAmountAgw;
    mapping(uint256 => string) private _tokenURIs;
    mapping(Tier => uint256) public tierMinted;
    mapping(Tier => uint256) public tierSupplyCap;
    mapping(Tier => uint256) public tierMinWrapAgw;

    event MintingEnabledUpdated(bool enabled);
    event WrappedNftMinted(
        address indexed to,
        uint256 indexed tokenId,
        Tier tier,
        uint256 wrapAmountAgw
    );
    event RoyaltyUpdated(address indexed receiver, uint96 feeNumeratorBps);
    event TierSupplyCapUpdated(Tier tier, uint256 supplyCap);

    /// @param initialOwner Deployer/owner (Travis). Controls the mint gate,
    ///        royalty config, and tier caps.
    /// @param royaltyReceiver Travis / Alpha Genesis treasury address that
    ///        receives EIP-2981 royalties. Pass address(0) to default to
    ///        the owner; set the real treasury before any mainnet deploy.
    constructor(address initialOwner, address royaltyReceiver)
        ERC721("Alpha Genesis Wrapped", "AGWNFT")
        Ownable(initialOwner)
    {
        tierMinWrapAgw[Tier.Bronze] = 1;
        tierMinWrapAgw[Tier.Silver] = 10;
        tierMinWrapAgw[Tier.Gold] = 100;
        tierMinWrapAgw[Tier.Genesis5D] = 1000;

        tierSupplyCap[Tier.Bronze] = 10000;
        tierSupplyCap[Tier.Silver] = 5000;
        tierSupplyCap[Tier.Gold] = 1000;
        tierSupplyCap[Tier.Genesis5D] = 250;

        address receiver = royaltyReceiver == address(0) ? initialOwner : royaltyReceiver;
        _setDefaultRoyalty(receiver, DEFAULT_ROYALTY_BPS);
    }

    /// @notice Tier earned by a given AGW wrap amount (whole AGW units).
    function tierForWrapAmount(uint256 wrapAmountAgw) public view returns (Tier) {
        if (wrapAmountAgw >= tierMinWrapAgw[Tier.Genesis5D]) return Tier.Genesis5D;
        if (wrapAmountAgw >= tierMinWrapAgw[Tier.Gold]) return Tier.Gold;
        if (wrapAmountAgw >= tierMinWrapAgw[Tier.Silver]) return Tier.Silver;
        require(wrapAmountAgw >= tierMinWrapAgw[Tier.Bronze], "Wrap at least 1 AGW");
        return Tier.Bronze;
    }

    /// @notice Mint one Wrapped NFT. Gated: reverts until the owner enables
    ///         minting. Tier is derived from `wrapAmountAgw`, never chosen
    ///         freely by the caller. The caller is responsible for proving
    ///         the wrap (e.g. an owner-run mint after verifying wrap
    ///         activity) — this source does not read the AGW token yet.
    function mint(address to, uint256 wrapAmountAgw, string calldata uri)
        external
        returns (uint256 tokenId)
    {
        require(mintingEnabled, "Minting is not enabled");
        require(to != address(0), "Mint to zero address");
        Tier tier = tierForWrapAmount(wrapAmountAgw);
        require(tierMinted[tier] < tierSupplyCap[tier], "Tier supply cap reached");

        tokenId = _nextTokenId++;
        tierMinted[tier] += 1;
        tokenTier[tokenId] = tier;
        tokenWrapAmountAgw[tokenId] = wrapAmountAgw;
        _tokenURIs[tokenId] = uri;

        _safeMint(to, tokenId);
        emit WrappedNftMinted(to, tokenId, tier, wrapAmountAgw);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return _tokenURIs[tokenId];
    }

    function totalMinted() external view returns (uint256) {
        return _nextTokenId - 1;
    }

    // --- owner-only configuration ---

    function setMintingEnabled(bool enabled) external onlyOwner {
        mintingEnabled = enabled;
        emit MintingEnabledUpdated(enabled);
    }

    /// @notice Update the EIP-2981 default royalty (capped at 10%).
    function setRoyalty(address receiver, uint96 feeNumeratorBps) external onlyOwner {
        require(receiver != address(0), "Royalty receiver is zero address");
        require(feeNumeratorBps <= MAX_ROYALTY_BPS, "Royalty above 10% cap");
        _setDefaultRoyalty(receiver, feeNumeratorBps);
        emit RoyaltyUpdated(receiver, feeNumeratorBps);
    }

    function setTierSupplyCap(Tier tier, uint256 supplyCap) external onlyOwner {
        require(supplyCap >= tierMinted[tier], "Cap below already minted");
        tierSupplyCap[tier] = supplyCap;
        emit TierSupplyCapUpdated(tier, supplyCap);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC2981)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
