// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract IBT is ERC20, Ownable {
    event BridgeBurn(address indexed user, uint256 amount, string suiAddress);

    constructor() ERC20("Inter-Blockchain Token", "IBT") Ownable(msg.sender) {}

    // Only the Bridge (Owner) can mint new tokens
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    // Users call this to "send" tokens to Sui
    function bridgeToSui(uint256 amount, string calldata suiAddress) external {
        _burn(msg.sender, amount);
        emit BridgeBurn(msg.sender, amount, suiAddress);
    }
}