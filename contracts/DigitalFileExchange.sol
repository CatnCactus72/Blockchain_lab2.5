// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract DigitalFileExchange {
    enum State {
        Created,
        Funded,
        KeyRevealed,
        Completed,
        Refunded
    }

    struct Deal {
        address payable seller; // Alice
        address payable buyer;  // Bob
        uint256 price;          // Giá bán (wei)
        bytes32 fileHash;       // d = SHA256(m) - Điều kiện V(m) = 1
        bytes32 keyHash;        // h_k = SHA256(k)
        bytes32 cipherHash;     // h_c = SHA256(c)
        bytes32 revealedKey;    // Khóa k Alice công bố
        uint256 revealTimeout;  // Thời gian tối đa để Alice gửi key sau khi Bob thanh toán (giây)
        uint256 disputeWindow;  // Thời gian để Bob kiểm tra file và khiếu nại (giây)
        uint256 fundedAt;       // Mốc thời gian Bob nạp tiền
        uint256 revealedAt;     // Mốc thời gian Alice công bố key
        State state;
    }

    uint256 public nextDealId;
    mapping(uint256 => Deal) public deals;

    event DealCreated(uint256 indexed dealId, address indexed seller, address indexed buyer, uint256 price, bytes32 fileHash);
    event DealFunded(uint256 indexed dealId, address indexed buyer, uint256 amount);
    event KeyRevealed(uint256 indexed dealId, bytes32 key);
    event DealCompleted(uint256 indexed dealId, address indexed seller, uint256 amount);
    event DealRefunded(uint256 indexed dealId, address indexed buyer, uint256 amount, string reason);

    modifier onlySeller(uint256 _dealId) {
        require(msg.sender == deals[_dealId].seller, "Chi nguoi ban (Alice) moi co quyen");
        _;
    }

    modifier onlyBuyer(uint256 _dealId) {
        require(msg.sender == deals[_dealId].buyer, "Chi nguoi mua (Bob) moi co quyen");
        _;
    }

    modifier inState(uint256 _dealId, State _expectedState) {
        require(deals[_dealId].state == _expectedState, "Trang thai giao dich khong hop le");
        _;
    }

    /**
     * @notice Bước 1: Alice khởi tạo giao dịch bán tệp tin số
     */
    function createDeal(
        address payable _buyer,
        uint256 _price,
        bytes32 _fileHash,
        bytes32 _keyHash,
        bytes32 _cipherHash,
        uint256 _revealTimeout,
        uint256 _disputeWindow
    ) external returns (uint256 dealId) {
        require(_buyer != address(0) && _buyer != msg.sender, "Dia chi nguoi mua khong hop le");
        require(_price > 0, "Gia ban phai lon hon 0");
        require(_revealTimeout >= 60 && _disputeWindow >= 60, "Thoi han toi thieu la 60 giay");

        dealId = nextDealId++;
        deals[dealId] = Deal({
            seller: payable(msg.sender),
            buyer: _buyer,
            price: _price,
            fileHash: _fileHash,
            keyHash: _keyHash,
            cipherHash: _cipherHash,
            revealedKey: bytes32(0),
            revealTimeout: _revealTimeout,
            disputeWindow: _disputeWindow,
            fundedAt: 0,
            revealedAt: 0,
            state: State.Created
        });

        emit DealCreated(dealId, msg.sender, _buyer, _price, _fileHash);
    }

    /**
     * @notice Bước 2: Bob khóa tiền thanh toán vào Smart Contract
     */
    function fundDeal(uint256 _dealId)
        external
        payable
        onlyBuyer(_dealId)
        inState(_dealId, State.Created)
    {
        Deal storage deal = deals[_dealId];
        require(msg.value == deal.price, "So tien gui khong khop voi gia ban");

        deal.fundedAt = block.timestamp;
        deal.state = State.Funded;

        emit DealFunded(_dealId, msg.sender, msg.value);
    }

    /**
     * @notice Bước 3: Alice công bố khóa giải mã k lên blockchain
     */
    function revealKey(uint256 _dealId, bytes32 _key)
        external
        onlySeller(_dealId)
        inState(_dealId, State.Funded)
    {
        Deal storage deal = deals[_dealId];
        require(block.timestamp <= deal.fundedAt + deal.revealTimeout, "Da qua thoi han cong bo khoa");
        require(sha256(abi.encodePacked(_key)) == deal.keyHash, "Khoa k khong khop voi cam ket keyHash");

        deal.revealedKey = _key;
        deal.revealedAt = block.timestamp;
        deal.state = State.KeyRevealed;

        emit KeyRevealed(_dealId, _key);
    }

    /**
     * @notice Bước 4a (Happy Path - Xác nhận sớm): Bob xác nhận tệp hợp lệ để Alice nhận tiền ngay
     */
    function confirmDelivery(uint256 _dealId)
        external
        onlyBuyer(_dealId)
        inState(_dealId, State.KeyRevealed)
    {
        Deal storage deal = deals[_dealId];
        deal.state = State.Completed;

        uint256 amount = deal.price;
        (bool success, ) = deal.seller.call{value: amount}("");
        require(success, "Chuyen tien cho nguoi ban that bai");

        emit DealCompleted(_dealId, deal.seller, amount);
    }

    /**
     * @notice Bước 4b (Happy Path - Hết thời gian khiếu nại): Alice rút tiền khi Bob không khiếu nại (hoặc Bob cố tình im lặng)
     */
    function withdrawFunds(uint256 _dealId)
        external
        onlySeller(_dealId)
        inState(_dealId, State.KeyRevealed)
    {
        Deal storage deal = deals[_dealId];
        require(block.timestamp > deal.revealedAt + deal.disputeWindow, "Chua het thoi gian cho khieu nai");

        deal.state = State.Completed;

        uint256 amount = deal.price;
        (bool success, ) = deal.seller.call{value: amount}("");
        require(success, "Chuyen tien cho nguoi ban that bai");

        emit DealCompleted(_dealId, deal.seller, amount);
    }

    /**
     * @notice Bước 4c (Timeout): Bob rút lại tiền nếu Alice không công bố khóa đúng hạn
     */
    function claimTimeoutRefund(uint256 _dealId)
        external
        onlyBuyer(_dealId)
        inState(_dealId, State.Funded)
    {
        Deal storage deal = deals[_dealId];
        require(block.timestamp > deal.fundedAt + deal.revealTimeout, "Chua het thoi han cong bo khoa");

        deal.state = State.Refunded;

        uint256 amount = deal.price;
        (bool success, ) = deal.buyer.call{value: amount}("");
        require(success, "Hoan tien cho nguoi mua that bai");

        emit DealRefunded(_dealId, deal.buyer, amount, "Timeout: Nguoi ban khong gui khoa");
    }

    /**
     * @notice Bước 4d (Chống gian lận - Dispute): Bob nộp bản mã chứng minh Alice giao tệp sai V(m) != 1
     * @param _ciphertext Bản mã c (đã được pad thành bội số của 32 bytes)
     * @param _originalLength Độ dài thực tế tính theo byte của tệp tin gốc m
     */
    function dispute(uint256 _dealId, bytes calldata _ciphertext, uint256 _originalLength)
        external
        onlyBuyer(_dealId)
        inState(_dealId, State.KeyRevealed)
    {
        Deal storage deal = deals[_dealId];
        require(block.timestamp <= deal.revealedAt + deal.disputeWindow, "Da het thoi han khieu nai");
        
        // 1. Xác minh bản mã Bob nộp chính là bản mã Alice đã cam kết ban đầu
        require(sha256(_ciphertext) == deal.cipherHash, "Ban ma khong khop voi cam ket cipherHash");
        require(_ciphertext.length % 32 == 0 && _ciphertext.length >= _originalLength, "Do dai ban ma khong hop le");
        require(_ciphertext.length - _originalLength < 32, "Do dai goc khong hop le");

        // 2. Giải mã từng khối 32 bytes trên chuỗi bằng khóa k Alice đã công bố
        uint256 numBlocks = _ciphertext.length / 32;
        bytes memory decryptedPadded = new bytes(_ciphertext.length);

        for (uint256 i = 0; i < numBlocks; i++) {
            bytes32 cipherBlock;
            uint256 offset = 32 + i * 32;
            assembly {
                cipherBlock := calldataload(add(_ciphertext.offset, mul(i, 32)))
            }
            bytes32 keystream = sha256(abi.encodePacked(deal.revealedKey, i));
            bytes32 plainBlock = cipherBlock ^ keystream;
            assembly {
                mstore(add(decryptedPadded, offset), plainBlock)
            }
        }

        // 3. Cắt bỏ phần padding để khôi phục đúng tệp tin m' có độ dài _originalLength
        bytes memory decryptedFile = new bytes(_originalLength);
        for (uint256 j = 0; j < _originalLength; j++) {
            decryptedFile[j] = decryptedPadded[j];
        }

        // 4. Kiểm tra điều kiện V(m') = SHA256(m') == fileHash (d)
        bytes32 computedFileHash = sha256(decryptedFile);
        require(computedFileHash != deal.fileHash, "Tep tin hoan toan hop le, khong the khieu nai!");

        // 5. Xác nhận Alice gian lận -> Hoàn trả 100% tiền cho Bob
        deal.state = State.Refunded;
        uint256 amount = deal.price;
        (bool success, ) = deal.buyer.call{value: amount}("");
        require(success, "Hoan tien cho nguoi mua that bai");

        emit DealRefunded(_dealId, deal.buyer, amount, "Fraud: Tep tin giai ma khong khop V(m)=1");
    }
}