module ibt_token::ibt {
    use sui::coin::{Self, TreasuryCap};
    use sui::event; 

    public struct IBT has drop {}

    // Changed eth_address to vector<u8> to support Ethereum's address format
    public struct BridgeBurnEvent has copy, drop {
        sender: address,
        amount: u64,
        eth_address: vector<u8>, 
    }

    fun init(witness: IBT, ctx: &mut TxContext) {
        let (treasury_cap, metadata) = coin::create_currency(
            witness, 
            9, 
            b"IBT", 
            b"Inter-Blockchain Token", 
            b"Bridgeable Token", 
            option::none(), 
            ctx
        );
        transfer::public_transfer(treasury_cap, tx_context::sender(ctx));
        transfer::public_share_object(metadata);
    }

    public entry fun mint(cap: &mut TreasuryCap<IBT>, amount: u64, recipient: address, ctx: &mut TxContext) {
        coin::mint_and_transfer(cap, amount, recipient, ctx);
    }

    // Changed eth_address parameter to vector<u8>
    public entry fun bridge_to_eth(cap: &mut TreasuryCap<IBT>, coin: coin::Coin<IBT>, eth_address: vector<u8>, ctx: &mut TxContext) {
        let amount = coin::value(&coin);
        
        event::emit(BridgeBurnEvent {
            sender: tx_context::sender(ctx),
            amount,
            eth_address,
        });

        coin::burn(cap, coin);
    }
}