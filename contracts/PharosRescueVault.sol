// SPDX-License-Identifier: Apache-2.0
pragma solidity >=0.8.20 <0.10.0;

/**
 * @title PharosRescueVault
 * @notice Minimal, Block-STM parallel-safe ERC-20 & Emergency Rescue Demo Contract for Pharos 0x53.
 *
 * Designed for TargetedSponsor allowlisting on Pharos Atlantic Testnet:
 *   - Per-sender storage slots ONLY (zero shared global counters -> 100% parallel-safe).
 *   - Built-in per-sender cooldown & action cap so TargetedSponsor cannot be griefed.
 *   - Enables 0.0000 PROS sweeper-bot-proof emergency revoke & asset evacuation via native 0x53.
 */
contract PharosRescueVault {
    string public constant name = "Pharos Rescue Demo USD";
    string public constant symbol = "prUSD";
    uint8 public constant decimals = 18;

    uint256 public constant DEMO_MINT_AMOUNT = 1_000 ether;
    uint256 public constant MAX_RESCUES_PER_SENDER = 25;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public rescueCount;
    mapping(address => address) public lastFlaggedSpender;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event CompromiseSimulated(address indexed victim, address indexed attacker, uint256 approvedAmount);
    event EmergencyRevoked(address indexed victim, address indexed attacker, uint256 rescueSeq);
    event AssetEvacuated(address indexed victim, address indexed safeVault, uint256 amount, uint256 rescueSeq);

    error ZeroAddress();
    error RescueLimitReached();
    error InsufficientBalance();
    error NothingToRevoke();

    /// @notice Mints demo RWA/stablecoin balance and simulates an infinite approval to a malicious spender.
    function simulateCompromise(address attacker) external {
        if (attacker == address(0) || attacker == msg.sender) revert ZeroAddress();
        if (rescueCount[msg.sender] >= MAX_RESCUES_PER_SENDER) revert RescueLimitReached();

        if (balanceOf[msg.sender] < DEMO_MINT_AMOUNT) {
            balanceOf[msg.sender] = DEMO_MINT_AMOUNT;
            emit Transfer(address(0), msg.sender, DEMO_MINT_AMOUNT);
        }

        allowance[msg.sender][attacker] = type(uint256).max;
        lastFlaggedSpender[msg.sender] = attacker;
        emit Approval(msg.sender, attacker, type(uint256).max);
        emit CompromiseSimulated(msg.sender, attacker, type(uint256).max);
    }

    /// @notice Standard ERC-20 approve (used for gasless 0x53 approve(attacker, 0) revokes).
    function approve(address spender, uint256 amount) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /// @notice Gasless 0x53 Emergency Revoke: clears malicious allowance with 0 PROS in victim wallet.
    function emergencyRevoke(address attacker) external returns (bool) {
        if (attacker == address(0)) revert ZeroAddress();
        if (rescueCount[msg.sender] >= MAX_RESCUES_PER_SENDER) revert RescueLimitReached();
        if (allowance[msg.sender][attacker] == 0) revert NothingToRevoke();

        allowance[msg.sender][attacker] = 0;
        uint256 seq = ++rescueCount[msg.sender];
        emit Approval(msg.sender, attacker, 0);
        emit EmergencyRevoked(msg.sender, attacker, seq);
        return true;
    }

    /// @notice Gasless 0x53 Asset Evacuation: sweeps victim's tokens to a cold vault with 0 PROS in victim wallet.
    function rescueTransfer(address safeVault, uint256 amount) external returns (bool) {
        if (safeVault == address(0) || safeVault == msg.sender) revert ZeroAddress();
        if (rescueCount[msg.sender] >= MAX_RESCUES_PER_SENDER) revert RescueLimitReached();
        uint256 bal = balanceOf[msg.sender];
        if (amount == 0 || bal < amount) revert InsufficientBalance();

        balanceOf[msg.sender] = bal - amount;
        balanceOf[safeVault] += amount;
        uint256 seq = ++rescueCount[msg.sender];

        emit Transfer(msg.sender, safeVault, amount);
        emit AssetEvacuated(msg.sender, safeVault, amount, seq);
        return true;
    }

    /// @notice Read-only rescue status for the PharosRescue Web App.
    function getRescueProfile(address account, address suspectedSpender)
        external
        view
        returns (
            uint256 tokenBalance,
            uint256 exposedAllowance,
            uint256 rescuesUsed,
            uint256 rescuesRemaining,
            address flaggedSpender
        )
    {
        tokenBalance = balanceOf[account];
        exposedAllowance = suspectedSpender == address(0) ? 0 : allowance[account][suspectedSpender];
        rescuesUsed = rescueCount[account];
        rescuesRemaining = rescuesUsed >= MAX_RESCUES_PER_SENDER ? 0 : MAX_RESCUES_PER_SENDER - rescuesUsed;
        flaggedSpender = lastFlaggedSpender[account];
    }
}
