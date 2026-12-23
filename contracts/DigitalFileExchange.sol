// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Escrow for small files. The buyer must verify and retain the
/// committed ciphertext before funding. Use a fresh random key per deal.
contract DigitalFileExchange {
    enum State { Created, Funded, KeyRevealed, Completed, Refunded }

    uint256 public constant MAX_BYTES = 32 * 1024;
    struct Deal {
        address payable seller;
        address payable buyer;
        uint256 price;
        bytes32 fileHash;
        bytes32 keyHash;
        bytes32 cipherHash;
        bytes32 revealedKey;
        uint32 originalLength;
        uint32 revealTimeout;
        uint32 reviewWindow;
        uint64 fundedAt;
        uint64 revealedAt;
        State state;
    }

    uint256 public nextDealId;
    mapping(uint256 => Deal) public deals;

    event DealCreated(uint256 indexed dealId, address indexed seller, address indexed buyer, uint256 price, bytes32 fileHash);
    event DealFunded(uint256 indexed dealId, uint256 amount);
    event KeyRevealed(uint256 indexed dealId, bytes32 key);
    event DealCompleted(uint256 indexed dealId, address indexed seller, uint256 amount);
    event DealRefunded(uint256 indexed dealId, address indexed buyer, uint256 amount, string reason);

    modifier onlySeller(uint256 id) {
        require(msg.sender == deals[id].seller, "Seller only");
        _;
    }

    modifier onlyBuyer(uint256 id) {
        require(msg.sender == deals[id].buyer, "Buyer only");
        _;
    }

    modifier inState(uint256 id, State expected) {
        require(id < nextDealId && deals[id].state == expected, "Invalid state");
        _;
    }

    function createDeal(
        address payable buyer, uint256 price, bytes32 fileHash, bytes32 keyHash,
        bytes32 cipherHash, uint32 originalLength, uint32 revealTimeout, uint32 reviewWindow
    ) external returns (uint256 id) {
        require(buyer != address(0) && buyer != msg.sender, "Invalid buyer");
        require(price > 0, "Invalid price");
        require(originalLength > 0 && originalLength <= MAX_BYTES, "Invalid length");
        require(revealTimeout >= 60 && reviewWindow >= 60, "Invalid duration");

        id = nextDealId++;
        Deal storage d = deals[id];
        d.seller = payable(msg.sender);
        d.buyer = buyer;
        d.price = price;
        d.fileHash = fileHash;
        d.keyHash = keyHash;
        d.cipherHash = cipherHash;
        d.originalLength = originalLength;
        d.revealTimeout = revealTimeout;
        d.reviewWindow = reviewWindow;
        emit DealCreated(id, msg.sender, buyer, price, fileHash);
    }

    function fundDeal(uint256 id) external payable onlyBuyer(id) inState(id, State.Created) {
        Deal storage d = deals[id];
        require(msg.value == d.price, "Wrong price");
        d.fundedAt = uint64(block.timestamp);
        d.state = State.Funded;
        emit DealFunded(id, msg.value);
    }

    function revealKey(uint256 id, bytes32 key) external onlySeller(id) inState(id, State.Funded) {
        Deal storage d = deals[id];
        require(block.timestamp <= d.fundedAt + d.revealTimeout, "Reveal expired");
        require(sha256(abi.encodePacked(key)) == d.keyHash, "Wrong key");
        d.revealedKey = key;
        d.revealedAt = uint64(block.timestamp);
        d.state = State.KeyRevealed;
        emit KeyRevealed(id, key);
    }

    function claimTimeoutRefund(uint256 id) external onlyBuyer(id) inState(id, State.Funded) {
        Deal storage d = deals[id];
        require(block.timestamp > d.fundedAt + d.revealTimeout, "Reveal still open");
        _refund(id, d, "Timeout");
    }

    /// @dev Explicit acceptance after local verification keeps ciphertext private.
    function confirmDelivery(uint256 id) external onlyBuyer(id) inState(id, State.KeyRevealed) {
        _paySeller(id, deals[id]);
    }

    /// @dev Buyer may still dispute after the review window. Silence alone
    /// never authorizes payment for an invalid file.
    function dispute(uint256 id, bytes calldata ciphertext)
        external onlyBuyer(id) inState(id, State.KeyRevealed)
    {
        Deal storage d = deals[id];
        require(!_valid(d, ciphertext), "Valid file");
        _refund(id, d, "Invalid file");
    }

    function withdrawFunds(uint256 id, bytes calldata ciphertext)
        external onlySeller(id) inState(id, State.KeyRevealed)
    {
        Deal storage d = deals[id];
        require(block.timestamp > d.revealedAt + d.reviewWindow, "Review still open");
        require(_valid(d, ciphertext), "Invalid file");
        _paySeller(id, d);
    }

    function _valid(Deal storage d, bytes memory data) private view returns (bool) {
        require(data.length == d.originalLength, "Wrong length");
        require(sha256(data) == d.cipherHash, "Wrong ciphertext");
        bytes32 key = d.revealedKey;
        // Solidity allocates the last word rounded to 32 bytes. SHA-256
        // reads only data.length bytes, including any trailing zero bytes.
        for (uint256 pos = 0; pos < data.length; pos += 32) {
            bytes32 mask = sha256(abi.encodePacked(key, pos / 32));
            assembly ("memory-safe") {
                let p := add(add(data, 32), pos)
                mstore(p, xor(mload(p), mask))
            }
        }
        return sha256(data) == d.fileHash;
    }

    function _paySeller(uint256 id, Deal storage d) private {
        d.state = State.Completed;
        (bool ok,) = d.seller.call{value: d.price}("");
        require(ok, "Payment failed");
        emit DealCompleted(id, d.seller, d.price);
    }

    function _refund(uint256 id, Deal storage d, string memory reason) private {
        d.state = State.Refunded;
        (bool ok,) = d.buyer.call{value: d.price}("");
        require(ok, "Refund failed");
        emit DealRefunded(id, d.buyer, d.price, reason);
    }
}
