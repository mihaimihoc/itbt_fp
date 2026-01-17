require('dotenv').config();
const { ethers } = require("ethers");
const { SuiClient } = require("@mysten/sui/client");
const { Ed25519Keypair } = require("@mysten/sui/keypairs/ed25519");
const { Transaction } = require("@mysten/sui/transactions");
const IBT_ABI = require("./IBT_ABI.json").abi;

const ethProvider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
const suiClient = new SuiClient({ url: process.env.SUI_RPC_URL });
const ethWallet = new ethers.Wallet(process.env.ETH_BRIDGE_PRIVATE_KEY, ethProvider);
const ethContract = new ethers.Contract(process.env.ETH_CONTRACT_ADDRESS, IBT_ABI, ethWallet);
const suiKeypair = Ed25519Keypair.fromSecretKey(process.env.SUI_BRIDGE_PRIVATE_KEY);

console.log("🚀 RELAYER STARTING (Polling Mode Activated)...");
console.log(`📦 Watching package: ${process.env.SUI_PACKAGE_ID}`);

let lastEthBlock = 0;
let lastSuiCursor = null;
let suiInitialized = false;

// Helper function to convert byte array to hex string
function bytesToHex(byteArray) {
    // byteArray is [102, 51, 57, 70, ...] 
    // Convert to "0xf39F..."
    return '0x' + byteArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

async function init() {
    // Initialize Ethereum
    const currentBlock = await ethProvider.getBlockNumber();
    lastEthBlock = Math.max(0, currentBlock - 100); 
    console.log(`📡 Monitoring Ethereum starting from block: ${lastEthBlock}`);
    
    // DEBUG: List ALL events from this package to see what exists
    console.log("\n🔍 DEBUG: Checking recent events from package...");
    try {
        const allEvents = await suiClient.queryEvents({
            query: { MoveModule: { 
                package: process.env.SUI_PACKAGE_ID, 
                module: 'ibt' 
            }},
            order: 'descending',
            limit: 5
        });
        console.log(`Found ${allEvents.data.length} total events from ibt module:`);
        allEvents.data.forEach((evt, i) => {
            console.log(`  ${i+1}. Type: ${evt.type}`);
            console.log(`     Data:`, evt.parsedJson);
        });
    } catch (err) {
        console.log("No events found or error:", err.message);
    }
    
    // Initialize Sui - get latest cursor to skip old events
    try {
        const eventType = `${process.env.SUI_PACKAGE_ID}::ibt::BridgeBurnEvent`;
        console.log(`\n🎯 Looking for specific event type: ${eventType}`);
        
        const { data, nextCursor } = await suiClient.queryEvents({
            query: { MoveEventType: eventType },
            order: 'descending',
            limit: 1
        });
        
        if (data.length > 0) {
            console.log(`✅ Found existing BridgeBurnEvent:`, data[0].parsedJson);
        }
        
        lastSuiCursor = nextCursor;
        suiInitialized = true;
        console.log(`📡 Monitoring Sui events from latest cursor\n`);
    } catch (err) {
        console.log(`📡 No previous Sui BridgeBurnEvents found, starting fresh\n`);
        suiInitialized = true;
    }
}

// 1. POLL ETHEREUM FOR EVENTS
async function checkEthEvents() {
    try {
        const currentBlock = await ethProvider.getBlockNumber();
        
        if (currentBlock > lastEthBlock) {
            const startBlock = lastEthBlock + 1;
            const endBlock = currentBlock;

            const logs = await ethContract.queryFilter("BridgeBurn", startBlock, endBlock);
            
            for (const log of logs) {
                const { user, amount, suiAddress } = log.args;
                console.log(`\n🌉 [ETH -> SUI] NEW Event: ${amount} tokens to ${suiAddress}`);
                
                try {
                    const tx = new Transaction();
                    tx.moveCall({
                        target: `${process.env.SUI_PACKAGE_ID}::ibt::mint`,
                        arguments: [
                            tx.object(process.env.SUI_TREASURY_CAP_ID), 
                            tx.pure.u64(amount.toString()), 
                            tx.pure.address(suiAddress)
                        ],
                    });
                    const result = await suiClient.signAndExecuteTransaction({ 
                        signer: suiKeypair, 
                        transaction: tx 
                    });
                    console.log(`✅ Sui Mint Successful: ${result.digest}`);
                } catch (e) { 
                    console.error("❌ Sui Mint Failed:", e.message); 
                }
            }
            
            lastEthBlock = currentBlock;
        }
    } catch (err) { 
        console.error("⚠️ ETH Polling Error:", err.message); 
    }
    setTimeout(checkEthEvents, 3000);
}

// 2. POLL SUI FOR EVENTS
async function checkSuiEvents() {
    if (!suiInitialized) {
        setTimeout(checkSuiEvents, 1000);
        return;
    }

    try {
        const eventType = `${process.env.SUI_PACKAGE_ID}::ibt::BridgeBurnEvent`;
        const { data, nextCursor } = await suiClient.queryEvents({
            query: { MoveEventType: eventType },
            cursor: lastSuiCursor,
            order: 'ascending'
        });

        if (data.length > 0) {
            console.log(`🔍 Sui poll: Found ${data.length} NEW events`);
        }

        for (const event of data) {
            const { amount, eth_address, sender } = event.parsedJson;
            
            // Convert byte array to hex address
            let ethAddressHex;
            if (Array.isArray(eth_address)) {
                // It's a byte array, convert to hex
                ethAddressHex = bytesToHex(eth_address);
            } else if (typeof eth_address === 'string') {
                // Already a string, use as-is
                ethAddressHex = eth_address;
            } else {
                console.error("❌ Unknown eth_address format:", eth_address);
                continue;
            }
            
            console.log(`\n🌉 [SUI -> ETH] Event Detected!`);
            console.log(`   Sender: ${sender}`);
            console.log(`   Amount: ${amount}`);
            console.log(`   To ETH: ${ethAddressHex}`);
            console.log(`   Raw eth_address:`, eth_address);
            
            try {
                const tx = await ethContract.mint(ethAddressHex, amount.toString());
                console.log(`⏳ ETH Mint Sent: ${tx.hash}`);
                await tx.wait();
                console.log(`✅ ETH Mint Successful!`);
            } catch (e) { 
                console.error("❌ ETH Mint Failed:", e.message); 
            }
        }
        
        if (nextCursor) {
            lastSuiCursor = nextCursor;
        }
        
    } catch (err) { 
        console.error("⚠️ Sui Polling Error:", err.message); 
    }
    
    setTimeout(checkSuiEvents, 3000);
}

init().then(() => {
    checkEthEvents();
    checkSuiEvents();
});