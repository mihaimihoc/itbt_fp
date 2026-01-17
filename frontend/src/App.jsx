/* Replace entire src/App.jsx */
import { useState, useEffect } from 'react';
import { ethers } from 'ethers';
import { useCurrentAccount, useSignAndExecuteTransaction, ConnectButton, useSuiClient } from '@mysten/dapp-kit';
import { Transaction } from '@mysten/sui/transactions';
import './App.css';

const ETH_CONTRACT_ADDRESS = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const SUI_PACKAGE_ID = "0xe70e5f5d60ee3471db0b784f4f16a8e29682aa7378b820cf44b75303dbf9ffd7";
const SUI_TREASURY_CAP = "0x778d09199f8da0b937369ca00cd1060002dc75790c0a99b2ffd904632cc82619";
const IBT_ABI = [
  "function bridgeToSui(uint256 amount, string suiAddress) external",
  "function balanceOf(address) view returns (uint256)"
];

// Helper: Convert hex address to RAW byte array (not ASCII!)
function hexToBytes(hex) {
  // Remove 0x prefix
  const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex;
  const bytes = [];
  // Parse each pair of hex characters as a byte
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes.push(parseInt(cleanHex.substring(i, i + 2), 16));
  }
  return bytes;
}

function App() {
  const suiClient = useSuiClient();
  const currentSuiAccount = useCurrentAccount();
  const { mutate: signAndExecuteSui } = useSignAndExecuteTransaction();

  const [amount, setAmount] = useState('');
  const [direction, setDirection] = useState('ETH_TO_SUI');
  const [ethAccount, setEthAccount] = useState(null);
  const [status, setStatus] = useState('Idle');
  const [ethBalance, setEthBalance] = useState('0');
  const [suiBalance, setSuiBalance] = useState('0');

  const fetchBalances = async () => {
    if (ethAccount) {
      try {
        const provider = new ethers.BrowserProvider(window.ethereum);
        const contract = new ethers.Contract(ETH_CONTRACT_ADDRESS, IBT_ABI, provider);
        const bal = await contract.balanceOf(ethAccount);
        setEthBalance(bal.toString());
      } catch (e) { console.error("ETH Balance Error", e); }
    }
    if (currentSuiAccount) {
      try {
        const coins = await suiClient.getCoins({
          owner: currentSuiAccount.address,
          coinType: `${SUI_PACKAGE_ID}::ibt::IBT`,
        });
        const total = coins.data.reduce((acc, coin) => acc + BigInt(coin.balance), 0n);
        setSuiBalance(total.toString());
      } catch (e) { console.error("Sui Balance Error", e); }
    }
  };

  useEffect(() => {
    fetchBalances();
    const interval = setInterval(fetchBalances, 5000);
    return () => clearInterval(interval);
  }, [ethAccount, currentSuiAccount]);

  const connectMetaMask = async () => {
    if (window.ethereum) {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      setEthAccount(accounts[0]);
    } else { alert("Please install MetaMask!"); }
  };

  const handleBridge = async () => {
    if (!amount || amount <= 0) return;
    setStatus('Processing...');
    try {
      if (direction === 'ETH_TO_SUI') {
        const provider = new ethers.BrowserProvider(window.ethereum);
        const signer = await provider.getSigner();
        const contract = new ethers.Contract(ETH_CONTRACT_ADDRESS, IBT_ABI, signer);
        const tx = await contract.bridgeToSui(ethers.toBigInt(amount), currentSuiAccount.address);
        await tx.wait();
        setStatus(`Success! Tokens burned on ETH. Watch Relayer...`);
      } else {
        // SUI -> ETH: Convert ETH address to RAW bytes
        const ethAddressBytes = hexToBytes(ethAccount);
        const bridgeAmount = BigInt(amount);
        
        console.log("ETH Address:", ethAccount);
        console.log("As bytes:", ethAddressBytes);
        console.log("Amount to bridge:", bridgeAmount.toString());
        
        const coins = await suiClient.getCoins({ 
          owner: currentSuiAccount.address, 
          coinType: `${SUI_PACKAGE_ID}::ibt::IBT` 
        });
        
        if (coins.data.length === 0) throw new Error("No IBT tokens on Sui to bridge!");

        // Calculate total balance
        const totalBalance = coins.data.reduce((sum, coin) => sum + BigInt(coin.balance), 0n);
        if (totalBalance < bridgeAmount) {
          throw new Error(`Insufficient balance. Have ${totalBalance}, need ${bridgeAmount}`);
        }

        const txb = new Transaction();
        
        // Merge all coins into one if needed, then split the exact amount
        let primaryCoin = txb.object(coins.data[0].coinObjectId);
        
        // Merge other coins if there are multiple
        if (coins.data.length > 1) {
          txb.mergeCoins(
            primaryCoin,
            coins.data.slice(1).map(coin => txb.object(coin.coinObjectId))
          );
        }
        
        // Split off the exact amount we want to bridge
        const coinToSend = txb.splitCoins(primaryCoin, [txb.pure.u64(bridgeAmount)]);
        
        // Bridge only the split coin
        txb.moveCall({
          target: `${SUI_PACKAGE_ID}::ibt::bridge_to_eth`,
          arguments: [
            txb.object(SUI_TREASURY_CAP), 
            coinToSend, // Use the split coin, not the original!
            txb.pure.vector('u8', ethAddressBytes)
          ],
        });

        signAndExecuteSui({ transaction: txb }, {
            onSuccess: (result) => {
              console.log("Sui burn successful:", result);
              setStatus("Success! Sui burn triggered. Watch relayer...");
              setTimeout(fetchBalances, 2000);
            },
            onError: (err) => {
              console.error("Sui error:", err);
              setStatus(`Sui Error: ${err.message}`);
            }
        });
      }
    } catch (err) { 
      console.error("Bridge error:", err);
      setStatus(`Error: ${err.message}`); 
    }
  };

  return (
    <div className="App">
      <div className="bridge-card">
        <h2>IBT Cross-Chain Bridge</h2>
        <div className="balance-container">
          <div className="bal-item">ETH: <strong>{ethBalance} IBT</strong></div>
          <div className="bal-item">Sui: <strong>{suiBalance} IBT</strong></div>
        </div>
        <div className="wallet-connect-grid">
          <button className="eth-connect" onClick={connectMetaMask}>
            {ethAccount ? `ETH: ${ethAccount.slice(0,6)}...` : "Connect MetaMask"}
          </button>
          <ConnectButton connectText="Connect Sui" />
        </div>
        <div className="bridge-logic">
          <input 
            type="number" 
            value={amount} 
            onChange={(e) => setAmount(e.target.value)} 
            placeholder="0.0" 
          />
          <button 
            className="direction-btn" 
            onClick={() => setDirection(direction === 'ETH_TO_SUI' ? 'SUI_TO_ETH' : 'ETH_TO_SUI')}
          >
            Direction: {direction === 'ETH_TO_SUI' ? "ETH ➔ Sui" : "Sui ➔ ETH"}
          </button>
          <button 
            className="bridge-execute-btn" 
            onClick={handleBridge} 
            disabled={!ethAccount || !currentSuiAccount}
          >
            Transfer Assets
          </button>
        </div>
        <div className="status-box">Status: <span>{status}</span></div>
      </div>
    </div>
  );
}
export default App;