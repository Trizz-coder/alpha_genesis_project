export const CONTRACT_SOURCE = `// SPDX-License-Identifier: MIT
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
}`;

export interface AuditFinding {
  id: string;
  severity: 'High' | 'Medium' | 'Low' | 'Informational';
  title: string;
  lines: string;
  lineStart: number;
  lineEnd: number;
  summary: string;
  impact: string;
  recommendation: string;
  scenarioKey?: 'decimals-mismatch' | 'stranded-transfer' | 'receive-noop' | 'owner-guard';
  scenarioLabel?: string;
}

export const AUDIT_FINDINGS: AuditFinding[] = [
  {
    id: 'AGW-01',
    severity: 'High',
    title: 'Missing Decimal Normalization Across Multi-Asset ERC-20 Deposits',
    lines: 'Lines 56–67',
    lineStart: 56,
    lineEnd: 67,
    summary:
      'wrapERC20() mints AGW (18 decimals) 1:1 with the raw token amount passed in, ignoring each ERC-20 token’s native decimals() (e.g., WBTC uses 8 decimals, USDC uses 6 decimals, WETH uses 18 decimals).',
    impact:
      'Depositing 1.0 WBTC (100,000,000 raw units) mints only 0.0000000001 AGW (100,000,000 wei), while depositing 1.0 ETH mints 10^18 wei of AGW. If AGW is traded as a unified ERC-20 on a DEX or pool, underlying assets with different decimals or market prices share a single fungible token ticker.',
    recommendation:
      'Either deploy separate wrapper contracts per underlying asset, or normalize amounts by 10**(18 - tokenDecimals) if all wrapped assets share parity (and store scaled claims carefully), or separate receipt tokens per asset.',
    scenarioKey: 'decimals-mismatch',
    scenarioLabel: 'Simulate 8-Decimal WBTC Wrap',
  },
  {
    id: 'AGW-02',
    severity: 'Medium',
    title: 'ERC-20 Transfers Do Not Move userAssetClaims, Stranding Recipients',
    lines: 'Lines 23, 70–75',
    lineStart: 70,
    lineEnd: 75,
    summary:
      'AGW inherits standard ERC20 transfer() and transferFrom(), which move AGW balances between addresses. However, unwrap() enforces require(userAssetClaims[msg.sender][asset] >= amount), and ERC20._update() is not overridden to reassign claims.',
    impact:
      'If a test depositor wraps 2 ETH to receive 2 AGW and transfers 1 AGW to a test recipient, the recipient holds 1 AGW but has userAssetClaims[recipient][ETH] == 0. The recipient cannot unwrap that AGW for ETH, and the depositor retains 2 ETH of claim despite holding only 1 AGW (effectively stranding 1 ETH until AGW returns to the depositor).',
    recommendation:
      'Either make AGW non-transferable (soulbound receipt token), or replace unified AGW with per-asset ERC-20 wrappers / ERC-1155 multi-token receipts so transferability and redemption claims remain invariant.',
    scenarioKey: 'stranded-transfer',
    scenarioLabel: 'Simulate Transfer & Unwrap Revert',
  },
  {
    id: 'AGW-03',
    severity: 'Low',
    title: 'receive() Fallback Duplicates Logic, Omits nonReentrant, and Silently Eats Zero/Unsupported Sends',
    lines: 'Lines 89–96',
    lineStart: 89,
    lineEnd: 96,
    summary:
      'Unlike wrapNative(), receive() does not carry the nonReentrant modifier and uses a conditional if (supportedAssets[NATIVE_COIN] && msg.value > 0) instead of require().',
    impact:
      'If the owner disables NATIVE_COIN via setSupportedAsset(address(0), false) and a user sends ETH directly to the contract address, the transaction succeeds without reverting and without minting AGW—locking the ETH in the contract permanently without updating lockedBalances[NATIVE_COIN].',
    recommendation:
      'Revert explicitly inside receive() when !supportedAssets[NATIVE_COIN] or msg.value == 0, add nonReentrant, or delegate directly to an internal _wrapNative(msg.sender, msg.value) helper.',
    scenarioKey: 'receive-noop',
    scenarioLabel: 'Simulate Silent receive() Trap',
  },
  {
    id: 'AGW-04',
    severity: 'Informational',
    title: 'Fee-on-Transfer ERC-20s & Forced Native ETH Desync Accounting',
    lines: 'Lines 61–64',
    lineStart: 61,
    lineEnd: 64,
    summary:
      'wrapERC20() credits lockedBalances[token] += amount before checking the actual balance delta received by address(this).',
    impact:
      'If the owner whitelists a fee-on-transfer or rebasing ERC-20 token, the contract credits more AGW and lockedBalances than the tokens actually received, causing the final withdrawer to revert on SafeERC20 transfer.',
    recommendation:
      'Measure balanceBefore = IERC20(token).balanceOf(address(this)) and balanceAfter after safeTransferFrom, crediting received = balanceAfter - balanceBefore, or explicitly restrict supportedAssets to standard non-deflationary tokens.',
    scenarioKey: 'owner-guard',
    scenarioLabel: 'Inspect Owner Whitelist Guard',
  },
];

export const CONTRACT_ABI = [
  {
    type: 'constructor',
    inputs: [{ name: 'initialOwner', type: 'address', internalType: 'address' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'receive',
    stateMutability: 'payable',
  },
  {
    type: 'function',
    name: 'NATIVE_COIN',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'allowance',
    inputs: [
      { name: 'owner', type: 'address', internalType: 'address' },
      { name: 'spender', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'approve',
    inputs: [
      { name: 'spender', type: 'address', internalType: 'address' },
      { name: 'value', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'balanceOf',
    inputs: [{ name: 'account', type: 'address', internalType: 'address' }],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'decimals',
    inputs: [],
    outputs: [{ name: '', type: 'uint8', internalType: 'uint8' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'lockedBalances',
    inputs: [{ name: '', type: 'address', internalType: 'address' }],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'name',
    inputs: [],
    outputs: [{ name: '', type: 'string', internalType: 'string' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'owner',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'renounceOwnership',
    inputs: [],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'setSupportedAsset',
    inputs: [
      { name: 'asset', type: 'address', internalType: 'address' },
      { name: 'supported', type: 'bool', internalType: 'bool' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'supportedAssets',
    inputs: [{ name: '', type: 'address', internalType: 'address' }],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'symbol',
    inputs: [],
    outputs: [{ name: '', type: 'string', internalType: 'string' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'totalSupply',
    inputs: [],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'transfer',
    inputs: [
      { name: 'to', type: 'address', internalType: 'address' },
      { name: 'value', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'transferFrom',
    inputs: [
      { name: 'from', type: 'address', internalType: 'address' },
      { name: 'to', type: 'address', internalType: 'address' },
      { name: 'value', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'transferOwnership',
    inputs: [{ name: 'newOwner', type: 'address', internalType: 'address' }],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'unwrap',
    inputs: [
      { name: 'asset', type: 'address', internalType: 'address' },
      { name: 'amount', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'userAssetClaims',
    inputs: [
      { name: '', type: 'address', internalType: 'address' },
      { name: '', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'wrapERC20',
    inputs: [
      { name: 'token', type: 'address', internalType: 'address' },
      { name: 'amount', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'wrapNative',
    inputs: [],
    outputs: [],
    stateMutability: 'payable',
  },
  {
    type: 'event',
    name: 'Approval',
    inputs: [
      { name: 'owner', type: 'address', indexed: true, internalType: 'address' },
      { name: 'spender', type: 'address', indexed: true, internalType: 'address' },
      { name: 'value', type: 'uint256', indexed: false, internalType: 'uint256' },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'AssetSupportUpdated',
    inputs: [
      { name: 'asset', type: 'address', indexed: true, internalType: 'address' },
      { name: 'supported', type: 'bool', indexed: false, internalType: 'bool' },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'OwnershipTransferred',
    inputs: [
      { name: 'previousOwner', type: 'address', indexed: true, internalType: 'address' },
      { name: 'newOwner', type: 'address', indexed: true, internalType: 'address' },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Transfer',
    inputs: [
      { name: 'from', type: 'address', indexed: true, internalType: 'address' },
      { name: 'to', type: 'address', indexed: true, internalType: 'address' },
      { name: 'value', type: 'uint256', indexed: false, internalType: 'uint256' },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Unwrapped',
    inputs: [
      { name: 'user', type: 'address', indexed: true, internalType: 'address' },
      { name: 'asset', type: 'address', indexed: true, internalType: 'address' },
      { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
      { name: 'burned', type: 'uint256', indexed: false, internalType: 'uint256' },
    ],
    anonymous: false,
  },
  {
    type: 'event',
    name: 'Wrapped',
    inputs: [
      { name: 'user', type: 'address', indexed: true, internalType: 'address' },
      { name: 'asset', type: 'address', indexed: true, internalType: 'address' },
      { name: 'amount', type: 'uint256', indexed: false, internalType: 'uint256' },
      { name: 'minted', type: 'uint256', indexed: false, internalType: 'uint256' },
    ],
    anonymous: false,
  },
] as const;

export const FUNCTION_SELECTORS: Record<string, string> = {
  wrapNative: '0x1d111d13',
  wrapERC20: '0x4b933725',
  unwrap: '0x39f47693',
  setSupportedAsset: '0xe086e5ec',
  transfer: '0xa9059cbb',
  approve: '0x095ea7b3',
  transferOwnership: '0xf2fde38b',
  receive: '0x',
};
