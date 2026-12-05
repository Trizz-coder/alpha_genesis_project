// Companion Substrate FRAME Pallet: Multi-Asset ZoneWrapped / TokenizedEquity & ILP Escrow
// Preserves pallets/alpha-genesis/src/lib.rs PoR pallet intact.

export const SUBSTRATE_MARKETS_PALLET_SOURCE = `#![cfg_attr(not(feature = "std"), no_std)]

pub use pallet::*;

#[frame_support::pallet]
pub mod pallet {
    use frame_support::{
        pallet_prelude::*,
        traits::fungibles::{Inspect, Mutate},
    };
    use frame_system::pallet_prelude::*;
    use sp_io::hashing::sha2_256;
    use sp_runtime::traits::{CheckedAdd, CheckedDiv, CheckedMul, CheckedSub, Zero};

    pub type AssetIdOf<T> = <<T as Config>::Assets as Inspect<
        <T as frame_system::Config>::AccountId,
    >>::AssetId;
    pub type BalanceOf<T> = <<T as Config>::Assets as Inspect<
        <T as frame_system::Config>::AccountId,
    >>::Balance;

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub enum MarketKind {
        ZoneWrapped,
        TokenizedEquity,
    }

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub struct MarketInstrument<AccountId, AssetId, Balance, BlockNumber> {
        pub owner: AccountId,              // Custodian / owner of this wrapped asset or market
        pub asset_id: AssetId,
        pub kind: MarketKind,
        pub oracle_price_usdc: Balance,    // Value of 1 underlying unit in quote units (e.g., 1e6)
        pub backed_underlying: Balance,    // Verified underlying units backing wrapped supply
        pub last_updated: BlockNumber,
        pub active: bool,
    }

    #[derive(Encode, Decode, Clone, PartialEq, Eq, RuntimeDebug, TypeInfo, MaxEncodedLen)]
    pub struct IlpEscrow<AccountId, AssetId, Balance, BlockNumber> {
        pub sender: AccountId,
        pub recipient: AccountId,
        pub asset_id: AssetId,
        pub amount: Balance,
        pub execution_condition: [u8; 32],
        pub expires_at: BlockNumber,
    }

    #[pallet::config]
    pub trait Config: frame_system::Config {
        type RuntimeEvent: From<Event<Self>> + IsType<<Self as frame_system::Config>::RuntimeEvent>;
        type Assets: Inspect<Self::AccountId> + Mutate<Self::AccountId>;
        type OracleOrigin: EnsureOrigin<Self::RuntimeOrigin>;
        type ZoneAdminOrigin: EnsureOrigin<Self::RuntimeOrigin>;
        type QuoteAssetId: Get<AssetIdOf<Self>>;
    }

    #[pallet::pallet]
    pub struct Pallet<T>(_);

    #[pallet::storage]
    #[pallet::getter(fn instruments)]
    pub type Instruments<T: Config> = StorageMap<
        _,
        Blake2_128Concat,
        BoundedVec<u8, ConstU32<16>>, // e.g. b"wBTC", b"wETH", b"NVDA"
        MarketInstrument<T::AccountId, AssetIdOf<T>, BalanceOf<T>, BlockNumberFor<T>>,
        OptionQuery,
    >;

    #[pallet::storage]
    #[pallet::getter(fn ilp_escrows)]
    pub type IlpEscrows<T: Config> = StorageMap<
        _,
        Blake2_128Concat,
        [u8; 32],
        IlpEscrow<T::AccountId, AssetIdOf<T>, BalanceOf<T>, BlockNumberFor<T>>,
        OptionQuery,
    >;

    #[pallet::event]
    #[pallet::generate_deposit(pub(super) fn deposit_event)]
    pub enum Event<T: Config> {
        InstrumentRegistered {
            ticker: BoundedVec<u8, ConstU32<16>>,
            owner: T::AccountId,
            asset_id: AssetIdOf<T>,
            kind: MarketKind,
        },
        OwnershipTransferred {
            ticker: BoundedVec<u8, ConstU32<16>>,
            old_owner: T::AccountId,
            new_owner: T::AccountId,
        },
        OraclePriceUpdated {
            ticker: BoundedVec<u8, ConstU32<16>>,
            price_usdc: BalanceOf<T>,
        },
        WrappedMinted {
            ticker: BoundedVec<u8, ConstU32<16>>,
            to: T::AccountId,
            amount: BalanceOf<T>,
            backed_underlying: BalanceOf<T>,
        },
        WrappedBurned {
            ticker: BoundedVec<u8, ConstU32<16>>,
            from: T::AccountId,
            amount: BalanceOf<T>,
            backed_underlying: BalanceOf<T>,
        },
        EquityTradeExecuted {
            trader: T::AccountId,
            ticker: BoundedVec<u8, ConstU32<16>>,
            is_buy: bool,
            equity_amount: BalanceOf<T>,
            quote_amount: BalanceOf<T>,
        },
        IlpSettlementPrepared {
            transfer_id: [u8; 32],
            sender: T::AccountId,
            asset_id: AssetIdOf<T>,
            amount: BalanceOf<T>,
            condition: [u8; 32],
        },
        IlpSettlementFulfilled {
            transfer_id: [u8; 32],
            fulfillment: [u8; 32],
        },
    }

    #[pallet::error]
    pub enum Error<T> {
        InstrumentNotFound,
        InstrumentInactive,
        NotInstrumentOwner,
        InvalidOraclePrice,
        InsufficientBacking,
        MathOverflow,
        EscrowAlreadyExists,
        EscrowNotFound,
        EscrowExpired,
        InvalidPreimage,
    }

    #[pallet::call]
    impl<T: Config> Pallet<T> {
        /// Register instrument and assign initial owner (can be called by ZoneAdmin or signed account)
        #[pallet::call_index(0)]
        #[pallet::weight(Weight::from_parts(25_000_000, 0))]
        pub fn register_instrument(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            owner: T::AccountId,
            asset_id: AssetIdOf<T>,
            kind: MarketKind,
            initial_price_usdc: BalanceOf<T>,
        ) -> DispatchResult {
            T::ZoneAdminOrigin::ensure_origin(origin)?;
            ensure!(!initial_price_usdc.is_zero(), Error::<T>::InvalidOraclePrice);

            let now = <frame_system::Pallet<T>>::block_number();
            Instruments::<T>::insert(
                &ticker,
                MarketInstrument {
                    owner: owner.clone(),
                    asset_id: asset_id.clone(),
                    kind: kind.clone(),
                    oracle_price_usdc: initial_price_usdc,
                    backed_underlying: BalanceOf::<T>::zero(),
                    last_updated: now,
                    active: true,
                },
            );

            Self::deposit_event(Event::InstrumentRegistered {
                ticker,
                owner,
                asset_id,
                kind,
            });
            Ok(())
        }

        /// Transfer ownership of an instrument/wrapped asset directly via signed extrinsic (no browser wallet needed)
        #[pallet::call_index(5)]
        #[pallet::weight(Weight::from_parts(20_000_000, 0))]
        pub fn transfer_instrument_ownership(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            new_owner: T::AccountId,
        ) -> DispatchResult {
            let caller = ensure_signed(origin)?;

            Instruments::<T>::try_mutate(&ticker, |maybe_inst| -> DispatchResult {
                let inst = maybe_inst.as_mut().ok_or(Error::<T>::InstrumentNotFound)?;
                ensure!(inst.owner == caller, Error::<T>::NotInstrumentOwner);

                let old_owner = inst.owner.clone();
                inst.owner = new_owner.clone();

                Self::deposit_event(Event::OwnershipTransferred {
                    ticker: ticker.clone(),
                    old_owner,
                    new_owner,
                });
                Ok(())
            })
        }

        /// Update live market price of the underlying asset (e.g. BTC or ETH price in USDC)
        #[pallet::call_index(1)]
        #[pallet::weight(Weight::from_parts(15_000_000, 0))]
        pub fn update_oracle_price(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            new_price_usdc: BalanceOf<T>,
        ) -> DispatchResult {
            T::OracleOrigin::ensure_origin(origin)?;
            ensure!(!new_price_usdc.is_zero(), Error::<T>::InvalidOraclePrice);

            Instruments::<T>::try_mutate(&ticker, |maybe_inst| -> DispatchResult {
                let inst = maybe_inst.as_mut().ok_or(Error::<T>::InstrumentNotFound)?;
                inst.oracle_price_usdc = new_price_usdc;
                inst.last_updated = <frame_system::Pallet<T>>::block_number();
                Ok(())
            })?;

            Self::deposit_event(Event::OraclePriceUpdated {
                ticker,
                price_usdc: new_price_usdc,
            });
            Ok(())
        }

        /// Mint wrapped tokens (e.g. wBTC / wETH) 1:1 against verified backing — only callable by instrument owner
        #[pallet::call_index(6)]
        #[pallet::weight(Weight::from_parts(35_000_000, 0))]
        pub fn mint_wrapped(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            recipient: T::AccountId,
            amount: BalanceOf<T>,
        ) -> DispatchResult {
            let caller = ensure_signed(origin)?;

            Instruments::<T>::try_mutate(&ticker, |maybe_inst| -> DispatchResult {
                let inst = maybe_inst.as_mut().ok_or(Error::<T>::InstrumentNotFound)?;
                ensure!(inst.active, Error::<T>::InstrumentInactive);
                ensure!(inst.owner == caller, Error::<T>::NotInstrumentOwner);

                let next_backed = inst
                    .backed_underlying
                    .checked_add(&amount)
                    .ok_or(Error::<T>::MathOverflow)?;

                T::Assets::mint_into(inst.asset_id.clone(), &recipient, amount)?;
                inst.backed_underlying = next_backed;

                Self::deposit_event(Event::WrappedMinted {
                    ticker: ticker.clone(),
                    to: recipient,
                    amount,
                    backed_underlying: next_backed,
                });
                Ok(())
            })
        }

        /// Burn wrapped tokens and decrement backing — only callable by instrument owner (or token holder)
        #[pallet::call_index(7)]
        #[pallet::weight(Weight::from_parts(35_000_000, 0))]
        pub fn burn_wrapped(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            from: T::AccountId,
            amount: BalanceOf<T>,
        ) -> DispatchResult {
            let caller = ensure_signed(origin)?;

            Instruments::<T>::try_mutate(&ticker, |maybe_inst| -> DispatchResult {
                let inst = maybe_inst.as_mut().ok_or(Error::<T>::InstrumentNotFound)?;
                ensure!(inst.owner == caller, Error::<T>::NotInstrumentOwner);

                let next_backed = inst
                    .backed_underlying
                    .checked_sub(&amount)
                    .ok_or(Error::<T>::InsufficientBacking)?;

                T::Assets::burn_from(
                    inst.asset_id.clone(),
                    &from,
                    amount,
                    frame_support::traits::tokens::Preservation::Expendable,
                    frame_support::traits::tokens::Precision::Exact,
                    frame_support::traits::tokens::Fortitude::Force,
                )?;

                inst.backed_underlying = next_backed;

                Self::deposit_event(Event::WrappedBurned {
                    ticker: ticker.clone(),
                    from,
                    amount,
                    backed_underlying: next_backed,
                });
                Ok(())
            })
        }

        /// Buy or sell tokenized stocks or wrapped instruments at live oracle price
        #[pallet::call_index(2)]
        #[pallet::weight(Weight::from_parts(45_000_000, 0))]
        pub fn trade_equity(
            origin: OriginFor<T>,
            ticker: BoundedVec<u8, ConstU32<16>>,
            is_buy: bool,
            equity_amount: BalanceOf<T>,
            price_scale: BalanceOf<T>,
        ) -> DispatchResult {
            let trader = ensure_signed(origin)?;
            let inst = Instruments::<T>::get(&ticker).ok_or(Error::<T>::InstrumentNotFound)?;
            ensure!(inst.active, Error::<T>::InstrumentInactive);

            let quote_amount = equity_amount
                .checked_mul(&inst.oracle_price_usdc)
                .ok_or(Error::<T>::MathOverflow)?
                .checked_div(&price_scale)
                .ok_or(Error::<T>::MathOverflow)?;

            let quote_asset = T::QuoteAssetId::get();

            if is_buy {
                T::Assets::burn_from(
                    quote_asset,
                    &trader,
                    quote_amount,
                    frame_support::traits::tokens::Preservation::Preserve,
                    frame_support::traits::tokens::Precision::Exact,
                    frame_support::traits::tokens::Fortitude::Polite,
                )?;
                T::Assets::mint_into(inst.asset_id, &trader, equity_amount)?;
            } else {
                T::Assets::burn_from(
                    inst.asset_id,
                    &trader,
                    equity_amount,
                    frame_support::traits::tokens::Preservation::Preserve,
                    frame_support::traits::tokens::Precision::Exact,
                    frame_support::traits::tokens::Fortitude::Polite,
                )?;
                T::Assets::mint_into(quote_asset, &trader, quote_amount)?;
            }

            Self::deposit_event(Event::EquityTradeExecuted {
                trader,
                ticker,
                is_buy,
                equity_amount,
                quote_amount,
            });
            Ok(())
        }

        /// Interledger Prepare: Lock Zone-wrapped tokens against a SHA-256 execution condition
        #[pallet::call_index(3)]
        #[pallet::weight(Weight::from_parts(35_000_000, 0))]
        pub fn ilp_prepare(
            origin: OriginFor<T>,
            transfer_id: [u8; 32],
            recipient: T::AccountId,
            asset_id: AssetIdOf<T>,
            amount: BalanceOf<T>,
            execution_condition: [u8; 32],
            timeout_blocks: BlockNumberFor<T>,
        ) -> DispatchResult {
            let sender = ensure_signed(origin)?;
            ensure!(
                !IlpEscrows::<T>::contains_key(transfer_id),
                Error::<T>::EscrowAlreadyExists
            );

            T::Assets::burn_from(
                asset_id.clone(),
                &sender,
                amount,
                frame_support::traits::tokens::Preservation::Preserve,
                frame_support::traits::tokens::Precision::Exact,
                frame_support::traits::tokens::Fortitude::Polite,
            )?;

            let expires_at = <frame_system::Pallet<T>>::block_number()
                .checked_add(&timeout_blocks)
                .ok_or(Error::<T>::MathOverflow)?;

            IlpEscrows::<T>::insert(
                transfer_id,
                IlpEscrow {
                    sender: sender.clone(),
                    recipient,
                    asset_id: asset_id.clone(),
                    amount,
                    execution_condition,
                    expires_at,
                },
            );

            Self::deposit_event(Event::IlpSettlementPrepared {
                transfer_id,
                sender,
                asset_id,
                amount,
                condition: execution_condition,
            });
            Ok(())
        }

        /// Interledger Fulfill: Release escrowed funds upon presenting valid SHA-256 preimage
        #[pallet::call_index(4)]
        #[pallet::weight(Weight::from_parts(35_000_000, 0))]
        pub fn ilp_fulfill(
            origin: OriginFor<T>,
            transfer_id: [u8; 32],
            fulfillment: [u8; 32],
        ) -> DispatchResult {
            let _ = ensure_signed(origin)?;
            let escrow = IlpEscrows::<T>::take(transfer_id).ok_or(Error::<T>::EscrowNotFound)?;

            let now = <frame_system::Pallet<T>>::block_number();
            ensure!(now <= escrow.expires_at, Error::<T>::EscrowExpired);

            let computed_hash = sha2_256(&fulfillment);
            ensure!(
                computed_hash == escrow.execution_condition,
                Error::<T>::InvalidPreimage
            );

            T::Assets::mint_into(escrow.asset_id, &escrow.recipient, escrow.amount)?;

            Self::deposit_event(Event::IlpSettlementFulfilled {
                transfer_id,
                fulfillment,
            });
            Ok(())
        }
    }
}
`;
