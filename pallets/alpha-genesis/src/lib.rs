#![cfg_attr(not(feature = "std"), no_std)]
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
}
