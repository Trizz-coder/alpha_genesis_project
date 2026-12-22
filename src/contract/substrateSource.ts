export const SUBSTRATE_PALLET_SOURCE = `#![cfg_attr(not(feature = "std"), no_std)]
extern crate alloc;

pub use pallet::*;

#[frame::pallet]
pub mod pallet {
    use frame::prelude::*;
    use sp_io::hashing::sha2_256;

    pub type AssetId = u32;
    pub type ClaimId = [u8; 32];
    pub type PacketNonce = u64;
    pub type DomainId = u8; // 1 = Bitcoin, 2 = Ethereum, 3 = CosmosZone, 4 = ILP

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub struct AssetConfig<Balance> {
        pub max_supply_cap: Balance,
        pub epoch_mint_limit: Balance,
        pub minted_this_epoch: Balance,
        pub last_epoch_block: u32,
        pub paused: bool,
    }

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub struct UserClaim<AccountId, Balance, BlockNumber> {
        pub owner: AccountId,
        pub asset_id: AssetId,
        pub amount: Balance,
        pub hashlock: [u8; 32],
        pub expires_at: BlockNumber,
        pub settled: bool,
    }

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub struct RouteConfig<Balance> {
        pub destination_domain: DomainId,
        pub fee_bps: u16,
        pub max_flow_per_window: Balance,
        pub current_window_flow: Balance,
        pub active: bool,
    }

    #[pallet::config]
    pub trait Config: frame_system::Config {
        type RuntimeEvent: From<Event<Self>> + IsType<<Self as frame_system::Config>::RuntimeEvent>;
        type Balance: Parameter
            + Member
            + AtLeast32BitUnsigned
            + Default
            + Copy
            + MaxEncodedLen;
        /// Number of blocks per mint rate-limit epoch
        #[pallet::constant]
        type EpochLength: Get<BlockNumberFor<Self>>;
    }

    #[pallet::pallet]
    pub struct Pallet<T>(_);

    // =========================================================================
    // STORAGE: Role-Separated Admin Controls
    // =========================================================================
    #[pallet::storage]
    pub type RootOwner<T: Config> = StorageValue<_, T::AccountId, OptionQuery>;

    #[pallet::storage]
    pub type PendingOwner<T: Config> = StorageValue<_, T::AccountId, OptionQuery>;

    #[pallet::storage]
    pub type RouteOperator<T: Config> = StorageValue<_, T::AccountId, OptionQuery>;

    #[pallet::storage]
    pub type EmergencyGuardian<T: Config> = StorageValue<_, T::AccountId, OptionQuery>;

    #[pallet::storage]
    pub type GlobalPaused<T: Config> = StorageValue<_, bool, ValueQuery>;

    // =========================================================================
    // STORAGE: Proof-of-Reserve & Asset Accounting
    // =========================================================================
    #[pallet::storage]
    pub type Assets<T: Config> =
        StorageMap<_, Blake2_128Concat, AssetId, AssetConfig<T::Balance>, OptionQuery>;

    #[pallet::storage]
    pub type VerifiedLockedReserves<T: Config> =
        StorageMap<_, Blake2_128Concat, AssetId, T::Balance, ValueQuery>;

    #[pallet::storage]
    pub type TotalWrappedMinted<T: Config> =
        StorageMap<_, Blake2_128Concat, AssetId, T::Balance, ValueQuery>;

    #[pallet::storage]
    pub type UserBalances<T: Config> = StorageDoubleMap<
        _,
        Blake2_128Concat,
        T::AccountId,
        Blake2_128Concat,
        AssetId,
        T::Balance,
        ValueQuery,
    >;

    // =========================================================================
    // STORAGE: Claims, ILP Routes & Replay Protection
    // =========================================================================
    #[pallet::storage]
    pub type UserClaims<T: Config> = StorageMap<
        _,
        Blake2_128Concat,
        ClaimId,
        UserClaim<T::AccountId, T::Balance, BlockNumberFor<T>>,
        OptionQuery,
    >;

    #[pallet::storage]
    pub type Routes<T: Config> =
        StorageMap<_, Blake2_128Concat, u32, RouteConfig<T::Balance>, OptionQuery>;

    #[pallet::storage]
    pub type ProcessedPackets<T: Config> =
        StorageDoubleMap<_, Blake2_128Concat, DomainId, Blake2_128Concat, PacketNonce, bool, ValueQuery>;

    // =========================================================================
    // EVENTS & ERRORS
    // =========================================================================
    #[pallet::event]
    #[pallet::generate_deposit(pub(super) fn deposit_event)]
    pub enum Event<T: Config> {
        OwnershipProposed { proposed: T::AccountId },
        OwnershipAccepted { new_owner: T::AccountId },
        RolesUpdated { operator: Option<T::AccountId>, guardian: Option<T::AccountId> },
        AssetRegistered { asset_id: AssetId, max_supply_cap: T::Balance },
        ReservesAttested { asset_id: AssetId, new_total_reserves: T::Balance, nonce: PacketNonce },
        WrappedMinted { asset_id: AssetId, to: T::AccountId, amount: T::Balance },
        ClaimCreated { claim_id: ClaimId, owner: T::AccountId, asset_id: AssetId, amount: T::Balance },
        ClaimSettled { claim_id: ClaimId, preimage: [u8; 32] },
        ClaimReclaimed { claim_id: ClaimId, owner: T::AccountId, amount: T::Balance },
        RouteUpdated { route_id: u32, active: bool },
        PauseStateChanged { asset_id: Option<AssetId>, paused: bool },
    }

    #[pallet::error]
    pub enum Error<T> {
        NotRootOwner,
        NotPendingOwner,
        NotRouteOperator,
        NotGuardianOrOwner,
        BridgePaused,
        AssetPaused,
        AssetNotFound,
        AssetAlreadyExists,
        InsufficientLockedReserves,
        SupplyCapExceeded,
        EpochMintLimitExceeded,
        ReplayPacketDetected,
        InsufficientUserBalance,
        ClaimNotFound,
        ClaimAlreadySettled,
        ClaimNotExpired,
        ClaimExpired,
        InvalidPreimage,
        RouteNotFound,
        RouteInactive,
        RouteFlowLimitExceeded,
        ArithmeticOverflow,
    }

    // =========================================================================
    // GENESIS CONFIG (Sets initial owner without needing a browser wallet)
    // =========================================================================
    #[pallet::genesis_config]
    #[derive(frame::prelude::DefaultNoBound)]
    pub struct GenesisConfig<T: Config> {
        pub initial_owner: Option<T::AccountId>,
    }

    #[pallet::genesis_build]
    impl<T: Config> BuildGenesisConfig for GenesisConfig<T> {
        fn build(&self) {
            if let Some(ref owner) = self.initial_owner {
                RootOwner::<T>::put(owner);
            }
        }
    }

    // =========================================================================
    // DISPATCHABLES (EXTRINSICS)
    // =========================================================================
    #[pallet::call]
    impl<T: Config> Pallet<T> {
        /// Bootstrap root owner if unset (one-time initialization) or update via RootOwner
        #[pallet::call_index(0)]
        #[pallet::weight(10_000)]
        pub fn propose_admin(origin: OriginFor<T>, new_owner: T::AccountId) -> DispatchResult {
            let who = ensure_signed(origin)?;
            match RootOwner::<T>::get() {
                Some(current) => ensure!(who == current, Error::<T>::NotRootOwner),
                None => {
                    RootOwner::<T>::put(&who);
                }
            }
            PendingOwner::<T>::put(&new_owner);
            Self::deposit_event(Event::OwnershipProposed { proposed: new_owner });
            Ok(())
        }

        /// Step 2 of safe ownership transfer
        #[pallet::call_index(1)]
        #[pallet::weight(10_000)]
        pub fn accept_admin(origin: OriginFor<T>) -> DispatchResult {
            let who = ensure_signed(origin)?;
            let pending = PendingOwner::<T>::get().ok_or(Error::<T>::NotPendingOwner)?;
            ensure!(who == pending, Error::<T>::NotPendingOwner);

            RootOwner::<T>::put(&who);
            PendingOwner::<T>::kill();
            Self::deposit_event(Event::OwnershipAccepted { new_owner: who });
            Ok(())
        }

        /// Assign delegated RouteOperator and EmergencyGuardian roles
        #[pallet::call_index(2)]
        #[pallet::weight(10_000)]
        pub fn set_roles(
            origin: OriginFor<T>,
            operator: Option<T::AccountId>,
            guardian: Option<T::AccountId>,
        ) -> DispatchResult {
            Self::ensure_owner(origin)?;
            if let Some(ref op) = operator {
                RouteOperator::<T>::put(op);
            }
            if let Some(ref gd) = guardian {
                EmergencyGuardian::<T>::put(gd);
            }
            Self::deposit_event(Event::RolesUpdated { operator, guardian });
            Ok(())
        }

        /// Register a wrapped asset (e.g. wBTC = 1, wETH = 2) with hard caps
        #[pallet::call_index(3)]
        #[pallet::weight(10_000)]
        pub fn register_asset(
            origin: OriginFor<T>,
            asset_id: AssetId,
            max_supply_cap: T::Balance,
            epoch_mint_limit: T::Balance,
        ) -> DispatchResult {
            Self::ensure_owner(origin)?;
            ensure!(!Assets::<T>::contains_key(asset_id), Error::<T>::AssetAlreadyExists);

            let config = AssetConfig {
                max_supply_cap,
                epoch_mint_limit,
                minted_this_epoch: Zero::zero(),
                last_epoch_block: 0,
                paused: false,
            };
            Assets::<T>::insert(asset_id, config);
            Self::deposit_event(Event::AssetRegistered { asset_id, max_supply_cap });
            Ok(())
        }

        /// Record verified L1/Zone collateral lock with replay protection
        #[pallet::call_index(4)]
        #[pallet::weight(10_000)]
        pub fn attest_reserve_lock(
            origin: OriginFor<T>,
            source_domain: DomainId,
            nonce: PacketNonce,
            asset_id: AssetId,
            amount_locked: T::Balance,
        ) -> DispatchResult {
            Self::ensure_owner(origin)?;
            ensure!(
                !ProcessedPackets::<T>::get(source_domain, nonce),
                Error::<T>::ReplayPacketDetected
            );
            ensure!(Assets::<T>::contains_key(asset_id), Error::<T>::AssetNotFound);

            ProcessedPackets::<T>::insert(source_domain, nonce, true);

            let new_reserves = VerifiedLockedReserves::<T>::get(asset_id)
                .checked_add(&amount_locked)
                .ok_or(Error::<T>::ArithmeticOverflow)?;
            VerifiedLockedReserves::<T>::insert(asset_id, new_reserves);

            Self::deposit_event(Event::ReservesAttested {
                asset_id,
                new_total_reserves: new_reserves,
                nonce,
            });
            Ok(())
        }

        /// Mint wrapped asset strictly bounded by Proof-of-Reserve & Supply Caps
        #[pallet::call_index(5)]
        #[pallet::weight(10_000)]
        pub fn mint_wrapped(
            origin: OriginFor<T>,
            asset_id: AssetId,
            recipient: T::AccountId,
            amount: T::Balance,
        ) -> DispatchResult {
            Self::ensure_owner(origin)?;
            ensure!(!GlobalPaused::<T>::get(), Error::<T>::BridgePaused);

            Assets::<T>::try_mutate(asset_id, |maybe_asset| -> DispatchResult {
                let asset = maybe_asset.as_mut().ok_or(Error::<T>::AssetNotFound)?;
                ensure!(!asset.paused, Error::<T>::AssetPaused);

                // Reset epoch counter if epoch window elapsed
                let current_block: u32 =
                    <frame_system::Pallet<T>>::block_number().try_into().unwrap_or(0);
                let epoch_len: u32 = T::EpochLength::get().try_into().unwrap_or(100);
                if current_block.saturating_sub(asset.last_epoch_block) >= epoch_len {
                    asset.minted_this_epoch = Zero::zero();
                    asset.last_epoch_block = current_block;
                }

                // 1. Check Epoch Mint Limit
                let next_epoch_minted = asset
                    .minted_this_epoch
                    .checked_add(&amount)
                    .ok_or(Error::<T>::ArithmeticOverflow)?;
                ensure!(
                    next_epoch_minted <= asset.epoch_mint_limit,
                    Error::<T>::EpochMintLimitExceeded
                );

                // 2. Check Max Supply Cap
                let current_supply = TotalWrappedMinted::<T>::get(asset_id);
                let next_supply = current_supply
                    .checked_add(&amount)
                    .ok_or(Error::<T>::ArithmeticOverflow)?;
                ensure!(next_supply <= asset.max_supply_cap, Error::<T>::SupplyCapExceeded);

                // 3. INVARIANT: TotalWrappedMinted <= VerifiedLockedReserves
                let reserves = VerifiedLockedReserves::<T>::get(asset_id);
                ensure!(next_supply <= reserves, Error::<T>::InsufficientLockedReserves);

                asset.minted_this_epoch = next_epoch_minted;
                TotalWrappedMinted::<T>::insert(asset_id, next_supply);

                UserBalances::<T>::try_mutate(&recipient, asset_id, |bal| -> DispatchResult {
                    *bal = bal.checked_add(&amount).ok_or(Error::<T>::ArithmeticOverflow)?;
                    Ok(())
                })?;

                Ok(())
            })?;

            Self::deposit_event(Event::WrappedMinted { asset_id, to: recipient, amount });
            Ok(())
        }

        /// Lock user balance into an HTLC Claim for Zone/ILP routing
        #[pallet::call_index(6)]
        #[pallet::weight(10_000)]
        pub fn create_ilp_claim(
            origin: OriginFor<T>,
            claim_id: ClaimId,
            route_id: u32,
            asset_id: AssetId,
            amount: T::Balance,
            hashlock: [u8; 32],
            expires_at: BlockNumberFor<T>,
        ) -> DispatchResult {
            let who = ensure_signed(origin)?;
            ensure!(!GlobalPaused::<T>::get(), Error::<T>::BridgePaused);

            // Enforce route active & flow circuit breaker
            Routes::<T>::try_mutate(route_id, |maybe_route| -> DispatchResult {
                let route = maybe_route.as_mut().ok_or(Error::<T>::RouteNotFound)?;
                ensure!(route.active, Error::<T>::RouteInactive);
                let next_flow = route
                    .current_window_flow
                    .checked_add(&amount)
                    .ok_or(Error::<T>::ArithmeticOverflow)?;
                ensure!(next_flow <= route.max_flow_per_window, Error::<T>::RouteFlowLimitExceeded);
                route.current_window_flow = next_flow;
                Ok(())
            })?;

            // Deduct from user balance into escrow claim
            UserBalances::<T>::try_mutate(&who, asset_id, |bal| -> DispatchResult {
                ensure!(*bal >= amount, Error::<T>::InsufficientUserBalance);
                *bal = bal.checked_sub(&amount).ok_or(Error::<T>::ArithmeticOverflow)?;
                Ok(())
            })?;

            let claim = UserClaim {
                owner: who.clone(),
                asset_id,
                amount,
                hashlock,
                expires_at,
                settled: false,
            };
            UserClaims::<T>::insert(claim_id, claim);

            Self::deposit_event(Event::ClaimCreated { claim_id, owner: who, asset_id, amount });
            Ok(())
        }

        /// Settle HTLC claim using SHA-256 preimage before expiry
        #[pallet::call_index(7)]
        #[pallet::weight(10_000)]
        pub fn settle_ilp_claim(
            origin: OriginFor<T>,
            claim_id: ClaimId,
            preimage: [u8; 32],
            beneficiary: T::AccountId,
        ) -> DispatchResult {
            let _ = ensure_signed(origin)?;
            let now = <frame_system::Pallet<T>>::block_number();

            UserClaims::<T>::try_mutate(claim_id, |maybe_claim| -> DispatchResult {
                let claim = maybe_claim.as_mut().ok_or(Error::<T>::ClaimNotFound)?;
                ensure!(!claim.settled, Error::<T>::ClaimAlreadySettled);
                ensure!(now <= claim.expires_at, Error::<T>::ClaimExpired);

                let computed_hash = sha2_256(&preimage);
                ensure!(computed_hash == claim.hashlock, Error::<T>::InvalidPreimage);

                claim.settled = true;

                UserBalances::<T>::try_mutate(&beneficiary, claim.asset_id, |bal| -> DispatchResult {
                    *bal = bal
                        .checked_add(&claim.amount)
                        .ok_or(Error::<T>::ArithmeticOverflow)?;
                    Ok(())
                })?;

                Ok(())
            })?;

            Self::deposit_event(Event::ClaimSettled { claim_id, preimage });
            Ok(())
        }

        /// Permissionless rollback: returns expired claim funds to original owner
        #[pallet::call_index(8)]
        #[pallet::weight(10_000)]
        pub fn reclaim_expired_claim(origin: OriginFor<T>, claim_id: ClaimId) -> DispatchResult {
            let _ = ensure_signed(origin)?;
            let now = <frame_system::Pallet<T>>::block_number();

            let claim = UserClaims::<T>::get(claim_id).ok_or(Error::<T>::ClaimNotFound)?;
            ensure!(!claim.settled, Error::<T>::ClaimAlreadySettled);
            ensure!(now > claim.expires_at, Error::<T>::ClaimNotExpired);

            UserClaims::<T>::remove(claim_id);
            UserBalances::<T>::try_mutate(&claim.owner, claim.asset_id, |bal| -> DispatchResult {
                *bal = bal
                    .checked_add(&claim.amount)
                    .ok_or(Error::<T>::ArithmeticOverflow)?;
                Ok(())
            })?;

            Self::deposit_event(Event::ClaimReclaimed {
                claim_id,
                owner: claim.owner,
                amount: claim.amount,
            });
            Ok(())
        }

        /// RouteOperator configures ILP / Zone routes & circuit breakers
        #[pallet::call_index(9)]
        #[pallet::weight(10_000)]
        pub fn configure_route(
            origin: OriginFor<T>,
            route_id: u32,
            destination_domain: DomainId,
            fee_bps: u16,
            max_flow_per_window: T::Balance,
            active: bool,
        ) -> DispatchResult {
            let who = ensure_signed(origin)?;
            let is_op = RouteOperator::<T>::get().map_or(false, |op| op == who);
            let is_owner = RootOwner::<T>::get().map_or(false, |ow| ow == who);
            ensure!(is_op || is_owner, Error::<T>::NotRouteOperator);

            Routes::<T>::insert(
                route_id,
                RouteConfig {
                    destination_domain,
                    fee_bps,
                    max_flow_per_window,
                    current_window_flow: Zero::zero(),
                    active,
                },
            );
            Self::deposit_event(Event::RouteUpdated { route_id, active });
            Ok(())
        }

        /// EmergencyGuardian or RootOwner can pause bridge or single asset instantly
        #[pallet::call_index(10)]
        #[pallet::weight(10_000)]
        pub fn set_pause(
            origin: OriginFor<T>,
            asset_id: Option<AssetId>,
            paused: bool,
        ) -> DispatchResult {
            let who = ensure_signed(origin)?;
            let is_gd = EmergencyGuardian::<T>::get().map_or(false, |g| g == who);
            let is_owner = RootOwner::<T>::get().map_or(false, |ow| ow == who);
            ensure!(is_gd || is_owner, Error::<T>::NotGuardianOrOwner);

            match asset_id {
                Some(id) => {
                    Assets::<T>::try_mutate(id, |maybe_asset| -> DispatchResult {
                        let asset = maybe_asset.as_mut().ok_or(Error::<T>::AssetNotFound)?;
                        asset.paused = paused;
                        Ok(())
                    })?;
                }
                None => {
                    GlobalPaused::<T>::put(paused);
                }
            }
            Self::deposit_event(Event::PauseStateChanged { asset_id, paused });
            Ok(())
        }
    }

    impl<T: Config> Pallet<T> {
        fn ensure_owner(origin: OriginFor<T>) -> DispatchResult {
            let who = ensure_signed(origin)?;
            let owner = RootOwner::<T>::get().ok_or(Error::<T>::NotRootOwner)?;
            ensure!(who == owner, Error::<T>::NotRootOwner);
            Ok(())
        }
    }
}`;

export interface SubstrateAuditFinding {
  id: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  title: string;
  lines: string;
  lineStart: number;
  lineEnd: number;
  summary: string;
  impact: string;
  recommendation: string;
  scenarioKey?: 'claim-overwrite' | 'route-saturation' | 'role-none-revoke' | 'por-invariant';
  scenarioLabel?: string;
}

export const SUBSTRATE_AUDIT_FINDINGS: SubstrateAuditFinding[] = [
  {
    id: 'PAL-01',
    severity: 'High',
    title: 'Duplicate claim_id Overwrites Existing Escrowed HTLC in create_ilp_claim',
    lines: 'Lines 327–376',
    lineStart: 327,
    lineEnd: 376,
    summary:
      'create_ilp_claim calls UserClaims::<T>::insert(claim_id, claim) without checking ensure!(!UserClaims::<T>::contains_key(claim_id), ...).',
    impact:
      'If a user (or relayer) submits create_ilp_claim with an already-active or unsettled claim_id, the previous UserClaim record is overwritten—permanently stranding the earlier claim’s deducted UserBalances amount in limbo.',
    recommendation:
      'Add ensure!(!UserClaims::<T>::contains_key(claim_id), Error::<T>::ClaimAlreadyExists) and check amount > Zero::zero() before deducting UserBalances.',
    scenarioKey: 'claim-overwrite',
    scenarioLabel: 'Simulate ClaimId Overwrite',
  },
  {
    id: 'PAL-02',
    severity: 'Medium',
    title: 'Routes.current_window_flow Never Resets & fee_bps Is Unapplied',
    lines: 'Lines 336–350, 429–453',
    lineStart: 336,
    lineEnd: 350,
    summary:
      'create_ilp_claim increments route.current_window_flow and checks max_flow_per_window, but RouteConfig lacks a last_window_block field to reset current_window_flow after a window elapses. Additionally, route.fee_bps is stored in configure_route but never deducted.',
    impact:
      'Once cumulative volume reaches max_flow_per_window, the route remains permanently halted (RouteFlowLimitExceeded) until RouteOperator manually re-calls configure_route.',
    recommendation:
      'Add last_window_block to RouteConfig (mirroring AssetConfig.last_epoch_block) and either deduct fee_bps in create_ilp_claim / settle_ilp_claim or document it as off-chain connector spread.',
    scenarioKey: 'route-saturation',
    scenarioLabel: 'Simulate Route Saturation',
  },
  {
    id: 'PAL-03',
    severity: 'Medium',
    title: 'set_roles Cannot Clear Delegated Roles When Passed None',
    lines: 'Lines 209–226',
    lineStart: 209,
    lineEnd: 226,
    summary:
      'set_roles only updates RouteOperator or EmergencyGuardian inside if let Some(ref ...). Passing None leaves the existing account in storage while emitting RolesUpdated { operator: None, guardian: None }.',
    impact:
      'RootOwner cannot revoke a compromised RouteOperator or EmergencyGuardian without assigning a replacement, and off-chain indexers observing RolesUpdated { operator: None } will falsely assume the role was cleared.',
    recommendation:
      'Call RouteOperator::<T>::kill() / EmergencyGuardian::<T>::kill() when None is passed, or separate set_route_operator and set_emergency_guardian into explicit Option<AccountId> extrinsics.',
    scenarioKey: 'role-none-revoke',
    scenarioLabel: 'Simulate None Role Call',
  },
  {
    id: 'PAL-04',
    severity: 'Low',
    title: 'Missing burn_wrapped / Reserve Release Path & Zero-Amount Guards',
    lines: 'Lines 271–324, 327–376',
    lineStart: 271,
    lineEnd: 324,
    summary:
      'TotalWrappedMinted <= VerifiedLockedReserves is strictly enforced in mint_wrapped, but there is no burn_wrapped extrinsic to decrement TotalWrappedMinted and release L1 collateral. Zero-amount calls also pass without a ZeroAmount error.',
    impact:
      'Wrapped supply is monotonic on-chain until an unwrap/burn extrinsic is added, and zero-value create_ilp_claim / attest_reserve_lock calls consume block weight and emit 0-value events.',
    recommendation:
      'Add burn_wrapped (decrementing UserBalances and TotalWrappedMinted and emitting a withdrawal proof) plus ensure!(amount > Zero::zero()) checks.',
    scenarioKey: 'por-invariant',
    scenarioLabel: 'Verify PoR Cap Enforcement',
  },
];

export const PALLET_METADATA_JSON = {
  pallet: 'AlphaGenesis',
  macro: '#[frame::pallet]',
  storagePrefix: 'AlphaGenesis',
  constants: [{ name: 'EpochLength', type: 'BlockNumberFor<T>', value: 100 }],
  storage: [
    { name: 'RootOwner', type: 'StorageValue<T::AccountId, OptionQuery>' },
    { name: 'PendingOwner', type: 'StorageValue<T::AccountId, OptionQuery>' },
    { name: 'RouteOperator', type: 'StorageValue<T::AccountId, OptionQuery>' },
    { name: 'EmergencyGuardian', type: 'StorageValue<T::AccountId, OptionQuery>' },
    { name: 'GlobalPaused', type: 'StorageValue<bool, ValueQuery>' },
    { name: 'Assets', type: 'StorageMap<Blake2_128Concat, AssetId, AssetConfig<Balance>, OptionQuery>' },
    { name: 'VerifiedLockedReserves', type: 'StorageMap<Blake2_128Concat, AssetId, Balance, ValueQuery>' },
    { name: 'TotalWrappedMinted', type: 'StorageMap<Blake2_128Concat, AssetId, Balance, ValueQuery>' },
    { name: 'UserBalances', type: 'StorageDoubleMap<Blake2_128Concat, AccountId, AssetId, Balance, ValueQuery>' },
    { name: 'UserClaims', type: 'StorageMap<Blake2_128Concat, ClaimId, UserClaim, OptionQuery>' },
    { name: 'Routes', type: 'StorageMap<Blake2_128Concat, u32, RouteConfig<Balance>, OptionQuery>' },
    { name: 'ProcessedPackets', type: 'StorageDoubleMap<Blake2_128Concat, DomainId, PacketNonce, bool, ValueQuery>' },
  ],
  calls: [
    { index: 0, name: 'propose_admin', weight: 10000, origin: 'Signed (Bootstrap or RootOwner)' },
    { index: 1, name: 'accept_admin', weight: 10000, origin: 'Signed (PendingOwner)' },
    { index: 2, name: 'set_roles', weight: 10000, origin: 'RootOwner' },
    { index: 3, name: 'register_asset', weight: 10000, origin: 'RootOwner' },
    { index: 4, name: 'attest_reserve_lock', weight: 10000, origin: 'RootOwner' },
    { index: 5, name: 'mint_wrapped', weight: 10000, origin: 'RootOwner' },
    { index: 6, name: 'create_ilp_claim', weight: 10000, origin: 'Signed' },
    { index: 7, name: 'settle_ilp_claim', weight: 10000, origin: 'Signed' },
    { index: 8, name: 'reclaim_expired_claim', weight: 10000, origin: 'Signed' },
    { index: 9, name: 'configure_route', weight: 10000, origin: 'RouteOperator | RootOwner' },
    { index: 10, name: 'set_pause', weight: 10000, origin: 'EmergencyGuardian | RootOwner' },
  ],
  errors: [
    'NotRootOwner',
    'NotPendingOwner',
    'NotRouteOperator',
    'NotGuardianOrOwner',
    'BridgePaused',
    'AssetPaused',
    'AssetNotFound',
    'AssetAlreadyExists',
    'InsufficientLockedReserves',
    'SupplyCapExceeded',
    'EpochMintLimitExceeded',
    'ReplayPacketDetected',
    'InsufficientUserBalance',
    'ClaimNotFound',
    'ClaimAlreadySettled',
    'ClaimNotExpired',
    'ClaimExpired',
    'InvalidPreimage',
    'RouteNotFound',
    'RouteInactive',
    'RouteFlowLimitExceeded',
    'ArithmeticOverflow',
  ],
};

export const SUBSTRATE_HARDENING_PATCH = `// Recommended Hardening Diffs for pallets/alpha-genesis/src/lib.rs

// 1. Prevent ClaimId overwrites in create_ilp_claim (PAL-01):
ensure!(!UserClaims::<T>::contains_key(claim_id), Error::<T>::ClaimAlreadyExists);
ensure!(amount > Zero::zero(), Error::<T>::ZeroAmount);

// 2. Allow revoking delegated roles with None in set_roles (PAL-03):
match operator {
    Some(ref op) => RouteOperator::<T>::put(op),
    None => RouteOperator::<T>::kill(),
}
match guardian {
    Some(ref gd) => EmergencyGuardian::<T>::put(gd),
    None => EmergencyGuardian::<T>::kill(),
}

// 3. Auto-reset RouteConfig flow window (PAL-02):
pub struct RouteConfig<Balance> {
    pub destination_domain: DomainId,
    pub fee_bps: u16,
    pub max_flow_per_window: Balance,
    pub current_window_flow: Balance,
    pub last_window_block: u32,
    pub active: bool,
}

// 4. Add burn_wrapped extrinsic to release L1 reserves cleanly (PAL-04):
#[pallet::call_index(11)]
#[pallet::weight(10_000)]
pub fn burn_wrapped(
    origin: OriginFor<T>,
    asset_id: AssetId,
    amount: T::Balance,
) -> DispatchResult {
    let who = ensure_signed(origin)?;
    ensure!(amount > Zero::zero(), Error::<T>::ZeroAmount);
    UserBalances::<T>::try_mutate(&who, asset_id, |bal| -> DispatchResult {
        ensure!(*bal >= amount, Error::<T>::InsufficientUserBalance);
        *bal = bal.checked_sub(&amount).ok_or(Error::<T>::ArithmeticOverflow)?;
        Ok(())
    })?;
    TotalWrappedMinted::<T>::try_mutate(asset_id, |sup| -> DispatchResult {
        *sup = sup.checked_sub(&amount).ok_or(Error::<T>::ArithmeticOverflow)?;
        Ok(())
    })?;
    Ok(())
}`;

export const POLKADOT_BOOTSTRAP_SCRIPT = `import { ApiPromise, WsProvider, Keyring } from '@polkadot/api';
import { cryptoWaitReady } from '@polkadot/util-crypto';

const WS_ENDPOINT = process.env.PARACHAIN_WS || 'ws://127.0.0.1:9944';
// Travis Bartlett is Owner / RootOwner / EmergencyGuardian. Seeds come from
// the environment only — never use publicly known dev seed accounts.
const ADMIN_URI = process.env.ADMIN_SEED;
const OPERATOR_URI = process.env.OPERATOR_SEED || ADMIN_URI;
const GUARDIAN_URI = process.env.GUARDIAN_SEED || ADMIN_URI;
if (!ADMIN_URI) throw new Error('ADMIN_SEED env var is required (Travis owner seed)');

async function sendExtrinsic(api: ApiPromise, signer: any, tx: any, label: string) {
  return new Promise<void>((resolve, reject) => {
    tx.signAndSend(signer, ({ status, dispatchError }) => {
      if (dispatchError) {
        if (dispatchError.isModule) {
          const decoded = api.registry.findMetaError(dispatchError.asModule);
          reject(new Error(\`[\${label}] \${decoded.section}.\${decoded.name}: \${decoded.docs.join(' ')}\`));
        } else {
          reject(new Error(\`[\${label}] \${dispatchError.toString()}\`));
        }
      } else if (status.isInBlock) {
        console.log(\`✅ [\${label}] Included in block: \${status.asInBlock.toHex()}\`);
        resolve();
      }
    });
  });
}

async function main() {
  await cryptoWaitReady();
  const provider = new WsProvider(WS_ENDPOINT);
  const api = await ApiPromise.create({ provider });

  const keyring = new Keyring({ type: 'sr25519' });
  const admin = keyring.addFromUri(ADMIN_URI); // Travis Bartlett — Owner / RootOwner
  const operator = keyring.addFromUri(OPERATOR_URI); // Northwave Operator (Travis-controlled)
  const guardian = keyring.addFromUri(GUARDIAN_URI); // Travis Bartlett — EmergencyGuardian

  console.log(\`Connected to Alpha Genesis Parachain as Travis Bartlett (Owner/RootOwner): \${admin.address}\`);

  // 1. Bootstrap & Accept Admin Ownership
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.proposeAdmin(admin.address),
    'ProposeAdmin'
  );
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.acceptAdmin(),
    'AcceptAdmin'
  );

  // 2. Delegate RouteOperator & EmergencyGuardian roles
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.setRoles(operator.address, guardian.address),
    'SetRoles'
  );

  // 3. Register Wrapped Assets (Asset 1 = wBTC, Asset 2 = wETH)
  await sendExtrinsic(
    api,
    admin,
    api.tx.alphaGenesis.registerAsset(1, '2100000000000000', '50000000000'),
    'RegisterAsset(wBTC)'
  );

  // 4. Configure ILP / Zone Route #101 using delegated RouteOperator key
  await sendExtrinsic(
    api,
    operator,
    api.tx.alphaGenesis.configureRoute(101, 4, 25, '10000000000', true),
    'ConfigureRoute(101)'
  );

  await api.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});`;

export const GENERATE_MASTER_OWNER_SCRIPT = `// scripts/generate-master-owner.ts
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';

async function main() {
  await cryptoWaitReady();
  const mnemonic = mnemonicGenerate(12);
  const keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  const master = keyring.addFromUri(mnemonic, { name: 'AlphaGenesisMasterOwner' });

  console.log('MASTER_OWNER_NAME="Master Owner"');
  console.log(\`MASTER_OWNER_ADDRESS="\${master.address}"\`);
  console.log(\`MASTER_OWNER_MNEMONIC="\${mnemonic}"\`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});`;

export const CREATE_WALLET_SCRIPT = `// scripts/create-wallet.ts
import fs from 'fs';
import path from 'path';
import readline from 'readline/promises';
import { cryptoWaitReady, mnemonicGenerate } from '@polkadot/util-crypto';
import { Keyring } from '@polkadot/keyring';

async function main() {
  await cryptoWaitReady();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const password = await rl.question('Enter a strong password to encrypt your keystore JSON: ');
  rl.close();

  if (!password || password.length < 10) {
    throw new Error('Password must be at least 10 characters.');
  }

  // 1. Generate 24-word cryptographic mnemonic locally
  const mnemonic = mnemonicGenerate(24);

  // 2. Derive Polkadot / Substrate Parachain Account (sr25519)
  const substrateKeyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
  const substratePair = substrateKeyring.addFromUri(mnemonic, {
    name: 'AlphaGenesis-MasterWallet',
  });

  // 3. Export password-encrypted Polkadot.js / SubWallet / Talisman-compatible JSON
  const encryptedJson = substratePair.toJson(password);
  const outDir = path.resolve(process.cwd(), '.keystore');
  fs.mkdirSync(outDir, { recursive: true });

  const filePath = path.join(outDir, \`\${substratePair.address}.json\`);
  fs.writeFileSync(filePath, JSON.stringify(encryptedJson, null, 2), { mode: 0o600 });

  console.log('\\n✅ Encrypted Wallet Created Locally');
  console.log(\`   Public SS58 Address : \${substratePair.address}\`);
  console.log(\`   Keystore File       : \${filePath}\`);
  console.log('\\n⚠️  Write down your 24-word recovery phrase offline and clear your terminal:');
  console.log(\`   \${mnemonic}\\n\`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});`;


