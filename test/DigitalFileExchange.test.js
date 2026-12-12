const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const {
  generateSecretKey,
  encryptFile,
  decryptFile,
  sha256Hex,
} = require("../utils/cryptoHelper");

describe("DigitalFileExchange - Hệ thống mua bán tệp tin số công bằng", function () {
  let exchange;
  let alice, bob, stranger;

  const PRICE = ethers.parseEther("1.0"); // 1 ETH
  const REVEAL_TIMEOUT = 3600; // 1 giờ
  const DISPUTE_WINDOW = 1800; // 30 phút

  // Nội dung tệp tin mẫu của Alice
  const secretContent = Buffer.from(
    "Tai lieu mat: Cong thuc thuat toan Blockchain Fair Exchange 2026!",
    "utf-8"
  );

  beforeEach(async function () {
    [alice, bob, stranger] = await ethers.getSigners();
    const DigitalFileExchange = await ethers.getContractFactory("DigitalFileExchange");
    exchange = await DigitalFileExchange.deploy();
    await exchange.waitForDeployment();
  });

  // =========================================================================
  // KỊCH BẢN 1: GIAO DỊCH THÀNH CÔNG (HAPPY PATH)
  // =========================================================================
  describe("Kịch bản 1: Giao dịch thành công (Cả hai bên trung thực)", function () {
    it("Bob nhận được tệp tin gốc hợp lệ V(m)=1 và Alice nhận đủ tiền (Bob xác nhận sớm)", async function () {
      const k = generateSecretKey();
      const encrypted = encryptFile(secretContent, k);

      // 1. Alice tạo deal trên chuỗi
      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          encrypted.fileHash,
          encrypted.keyHash,
          encrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      // 2. Bob kiểm tra cipherHash off-chain khớp rồi nạp tiền khóa vào contract
      expect(sha256Hex(Buffer.from(encrypted.ciphertextHex.slice(2), "hex"))).to.equal(
        encrypted.cipherHash
      );
      await exchange.connect(bob).fundDeal(0, { value: PRICE });

      // 3. Alice công bố khóa k
      await exchange.connect(alice).revealKey(0, k);

      // 4. Bob lấy khóa k từ contract và giải mã tệp tin off-chain
      const dealOnChain = await exchange.deals(0);
      const { decryptedBuffer, computedFileHash } = decryptFile(
        encrypted.ciphertextHex,
        dealOnChain.revealedKey,
        encrypted.originalLength
      );

      // Kiểm tra tính đúng đắn của tệp giải mã: V(m) = SHA256(m) == d
      expect(computedFileHash).to.equal(encrypted.fileHash);
      expect(decryptedBuffer.toString("utf-8")).to.equal(secretContent.toString("utf-8"));

      // 5. Bob xác nhận nhận hàng -> Alice nhận đủ 1 ETH
      await expect(exchange.connect(bob).confirmDelivery(0)).to.changeEtherBalances(
        [exchange, alice],
        [-PRICE, PRICE]
      );

      const finalDeal = await exchange.deals(0);
      expect(finalDeal.state).to.equal(3); // State.Completed
    });

    it("Alice tự rút tiền sau khi hết thời gian khiếu nại nếu Bob im lặng", async function () {
      const k = generateSecretKey();
      const encrypted = encryptFile(secretContent, k);

      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          encrypted.fileHash,
          encrypted.keyHash,
          encrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      await exchange.connect(bob).fundDeal(0, { value: PRICE });
      await exchange.connect(alice).revealKey(0, k);

      // Tua nhanh thời gian vượt qua disputeWindow
      await time.increase(DISPUTE_WINDOW + 1);

      await expect(exchange.connect(alice).withdrawFunds(0)).to.changeEtherBalances(
        [exchange, alice],
        [-PRICE, PRICE]
      );
    });
  });

  // =========================================================================
  // KỊCH BẢN 2: CHỐNG GIAN LẬN (FRAUD & DISPUTE)
  // =========================================================================
  describe("Kịch bản 2: Chống gian lận (Alice hoặc Bob không tuân thủ giao thức)", function () {
    it("Alice gian lận mã hóa tệp tin rác -> Bob gọi dispute() thu hồi 100% tiền", async function () {
      const k = generateSecretKey();
      const agreedFileHash = sha256Hex(secretContent); // Giá trị d hai bên thỏa thuận

      // Alice tráo tệp tin thật bằng tệp tin rác khi mã hóa
      const fakeContent = Buffer.from("Day la file rac khong co gia tri gi ca!", "utf-8");
      const fakeEncrypted = encryptFile(fakeContent, k);

      // Alice tạo deal với fileHash = agreedFileHash (d), nhưng cipherHash là của file rác
      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          agreedFileHash,
          fakeEncrypted.keyHash,
          fakeEncrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      // Bob nạp tiền
      await exchange.connect(bob).fundDeal(0, { value: PRICE });

      // Alice công bố khóa k (khớp keyHash nên qua được bước revealKey)
      await exchange.connect(alice).revealKey(0, k);

      // Bob giải mã và phát hiện SHA256(m') != d
      const { computedFileHash } = decryptFile(
        fakeEncrypted.ciphertextHex,
        k,
        fakeEncrypted.originalLength
      );
      expect(computedFileHash).to.not.equal(agreedFileHash);

      // Bob gửi bản mã lên Smart Contract để khiếu nại -> Được hoàn lại 100% tiền
      await expect(
        exchange
          .connect(bob)
          .dispute(0, fakeEncrypted.ciphertextHex, fakeEncrypted.originalLength)
      ).to.changeEtherBalances([exchange, bob], [-PRICE, PRICE]);

      const finalDeal = await exchange.deals(0);
      expect(finalDeal.state).to.equal(4); // State.Refunded
    });

    it("Alice cố tình gửi khóa k giả mạo -> Smart Contract từ chối ngay", async function () {
      const k = generateSecretKey();
      const wrongKey = generateSecretKey();
      const encrypted = encryptFile(secretContent, k);

      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          encrypted.fileHash,
          encrypted.keyHash,
          encrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      await exchange.connect(bob).fundDeal(0, { value: PRICE });

      await expect(exchange.connect(alice).revealKey(0, wrongKey)).to.be.revertedWith(
        "Khoa k khong khop voi cam ket keyHash"
      );
    });

    it("Bob gian lận gọi dispute() dù tệp tin hoàn toàn hợp lệ -> Smart Contract từ chối", async function () {
      const k = generateSecretKey();
      const encrypted = encryptFile(secretContent, k);

      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          encrypted.fileHash,
          encrypted.keyHash,
          encrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      await exchange.connect(bob).fundDeal(0, { value: PRICE });
      await exchange.connect(alice).revealKey(0, k);

      // Bob cố tình khiếu nại gian để đòi lại tiền sau khi đã có file chuẩn
      await expect(
        exchange.connect(bob).dispute(0, encrypted.ciphertextHex, encrypted.originalLength)
      ).to.be.revertedWith("Tep tin hoan toan hop le, khong the khieu nai!");
    });
  });

  // =========================================================================
  // KỊCH BẢN 3: HẾT THỜI HẠN (TIMEOUT)
  // =========================================================================
  describe("Kịch bản 3: Hết thời hạn giao dịch (Timeout)", function () {
    it("Alice không công bố khóa đúng hạn -> Bob gọi claimTimeoutRefund() thu hồi 100% tiền", async function () {
      const k = generateSecretKey();
      const encrypted = encryptFile(secretContent, k);

      await exchange
        .connect(alice)
        .createDeal(
          bob.address,
          PRICE,
          encrypted.fileHash,
          encrypted.keyHash,
          encrypted.cipherHash,
          REVEAL_TIMEOUT,
          DISPUTE_WINDOW
        );

      // Bob nạp tiền
      await exchange.connect(bob).fundDeal(0, { value: PRICE });

      // Tua nhanh thời gian vượt quá REVEAL_TIMEOUT (Alice biến mất)
      await time.increase(REVEAL_TIMEOUT + 1);

      // Alice quay lại muộn cũng không thể công bố khóa được nữa
      await expect(exchange.connect(alice).revealKey(0, k)).to.be.revertedWith(
        "Da qua thoi han cong bo khoa"
      );

      // Bob thu hồi toàn bộ tiền
      await expect(exchange.connect(bob).claimTimeoutRefund(0)).to.changeEtherBalances(
        [exchange, bob],
        [-PRICE, PRICE]
      );

      const finalDeal = await exchange.deals(0);
      expect(finalDeal.state).to.equal(4); // State.Refunded
    });
  });
});