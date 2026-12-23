const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { MAX_BYTES, encryptFile, generateSecretKey, sha256Hex } = require("../utils/cryptoHelper");
const { PRICE, TIMEOUT, REVIEW, checkOffer, verify, reveal } = require("../scripts/exchange");

const original = Buffer.from([0, 1, 255, 2, 0, 0]);
const key = generateSecretKey();
const digest = sha256Hex(original);
const good = encryptFile(original, key);
const bad = encryptFile(Buffer.alloc(original.length), key);
const cipher = good.ciphertextHex;

async function deployment() {
  const [alice, bob, eve] = await ethers.getSigners();
  const seller = await ethers.deployContract("DigitalFileExchange");
  const buyer = seller.connect(bob);
  const other = seller.connect(eve);
  const offer = (e = good, overrides = {}) => {
    const options = { buyer: bob.address, price: PRICE, hash: digest, size: e.originalLength,
      timeout: TIMEOUT, review: REVIEW, ...overrides };
    return seller.createDeal(options.buyer, options.price, options.hash, e.keyHash,
      e.cipherHash, options.size, options.timeout, options.review);
  };
  const fund = (id = 0) => buyer.fundDeal(id, { value: PRICE });
  return { alice, bob, seller, buyer, other, offer, fund };
}

async function opened() {
  const f = await deployment();
  await f.offer();
  return f;
}

async function funded() {
  const f = await opened();
  await f.fund();
  return f;
}

async function delivered() {
  const f = await funded();
  await f.seller.revealKey(0, key);
  return f;
}

describe("DigitalFileExchange", function () {
  it("Bob kiểm tra tệp nhị phân và Alice nhận đủ tiền", async function () {
    const { alice, seller, buyer } = await loadFixture(delivered);
    const result = verify(await seller.deals(0), ethers.getBytes(cipher));
    expect(result.valid).to.equal(true);
    expect(result.decryptedBuffer).to.deep.equal(original);
    await expect(buyer.confirmDelivery(0)).to.changeEtherBalances([seller, alice], [-PRICE, PRICE]);
    expect((await seller.deals(0)).state).to.equal(3);
  });

  it("Bob im lặng, Alice chứng minh tệp đúng sau thời gian xem xét", async function () {
    const { seller, alice } = await loadFixture(delivered);
    const d = await seller.deals(0);
    await time.setNextBlockTimestamp(d.revealedAt + d.reviewWindow);
    await expect(seller.withdrawFunds(0, cipher)).to.be.revertedWith("Review still open");
    await expect(seller.withdrawFunds(0, cipher)).to.changeEtherBalance(alice, PRICE);
  });

  for (const late of [false, true]) {
    it("Tệp sai được hoàn tiền " + (late ? "kể cả khi Bob quay lại muộn" : "ngay sau khi nhận khóa"), async function () {
      const { seller, buyer, bob, offer, fund } = await loadFixture(deployment);
      await offer(bad);
      await fund();
      await seller.revealKey(0, key);
      expect(verify(await seller.deals(0), ethers.getBytes(bad.ciphertextHex)).valid).to.equal(false);
      if (late) {
        await time.increase(REVIEW + 1);
        await expect(seller.withdrawFunds(0, bad.ciphertextHex)).to.be.revertedWith("Invalid file");
        await expect(seller.withdrawFunds(0, cipher)).to.be.revertedWith("Wrong ciphertext");
      }
      await expect(buyer.dispute(0, bad.ciphertextHex)).to.changeEtherBalances([seller, bob], [-PRICE, PRICE]);
      expect((await seller.deals(0)).state).to.equal(4);
      await expect(buyer.dispute(0, bad.ciphertextHex)).to.be.revertedWith("Invalid state");
    });
  }

  it("Khóa sai không làm thay đổi trạng thái", async function () {
    const { seller } = await loadFixture(funded);
    await expect(seller.revealKey(0, generateSecretKey())).to.be.revertedWith("Wrong key");
    expect((await seller.deals(0)).state).to.equal(1);
  });

  it("Alice gửi khóa đúng giây cuối", async function () {
    const { seller } = await loadFixture(funded);
    const d = await seller.deals(0);
    await time.setNextBlockTimestamp(d.fundedAt + d.revealTimeout);
    await expect(seller.revealKey(0, key)).to.emit(seller, "KeyRevealed").withArgs(0, key);
  });

  it("Đúng hạn chưa được hoàn, quá hạn không nhận khóa và Bob lấy lại đủ tiền", async function () {
    const { seller, buyer, bob } = await loadFixture(funded);
    const d = await seller.deals(0);
    await time.setNextBlockTimestamp(d.fundedAt + d.revealTimeout);
    await expect(buyer.claimTimeoutRefund(0)).to.be.revertedWith("Reveal still open");
    await expect(seller.revealKey(0, key)).to.be.revertedWith("Reveal expired");
    await expect(buyer.claimTimeoutRefund(0)).to.changeEtherBalances([seller, bob], [-PRICE, PRICE]);
    await expect(buyer.claimTimeoutRefund(0)).to.be.revertedWith("Invalid state");
  });

  it("CLI dừng gửi khóa khi quá sát hạn", async function () {
    const { seller } = await loadFixture(funded);
    await time.increase(TIMEOUT - 90);
    await expect(reveal(seller, 0, key)).to.be.rejectedWith("Quá sát hạn");
  });

  it("Bob không thể thay đổi độ dài hoặc thay bản mã", async function () {
    const { buyer } = await loadFixture(delivered);
    await expect(buyer.dispute(0, cipher.slice(0, -2))).to.be.revertedWith("Wrong length");
    await expect(buyer.dispute(0, cipher + "00")).to.be.revertedWith("Wrong length");
    await expect(buyer.dispute(0, bad.ciphertextHex)).to.be.revertedWith("Wrong ciphertext");
    await expect(buyer.dispute(0, cipher)).to.be.revertedWith("Valid file");
    await expect(buyer.claimTimeoutRefund(0)).to.be.revertedWith("Invalid state");
  });

  it("Từ chối người mua, giá, độ dài và thời hạn không hợp lệ", async function () {
    const { alice, seller, offer } = await loadFixture(deployment);
    expect(await seller.MAX_BYTES()).to.equal(MAX_BYTES);
    for (const buyer of [ethers.ZeroAddress, alice.address])
      await expect(offer(good, { buyer })).to.be.revertedWith("Invalid buyer");
    await expect(offer(good, { price: 0 })).to.be.revertedWith("Invalid price");
    for (const size of [0, MAX_BYTES + 1]) {
      expect(() => encryptFile(Buffer.alloc(size), key)).to.throw();
      await expect(offer(good, { size })).to.be.revertedWith("Invalid length");
    }
    for (const opts of [{ timeout: 59 }, { review: 0 }])
      await expect(offer(good, opts)).to.be.revertedWith("Invalid duration");
  });

  it("CLI kiểm tra độc lập người bán, người mua, giá, d, thời gian và bản mã", async function () {
    const { seller, alice, bob } = await loadFixture(opened);
    const d = (await seller.deals(0)).toObject();
    const check = (changes, data = ethers.getBytes(cipher)) =>
      checkOffer({ ...d, ...changes }, data, bob.address, alice.address, digest);
    expect(() => check({})).not.to.throw();
    for (const options of [{ seller: bob.address }, { buyer: alice.address }, { price: 1n },
      { fileHash: ethers.ZeroHash }, { revealTimeout: 1n }, { reviewWindow: 1n },
      { originalLength: 1n }, { state: 1n }]) expect(() => check(options)).to.throw();
    expect(() => check({}, ethers.getBytes(bad.ciphertextHex))).to.throw();
  });

  it("Không nhận tiền thiếu, thừa hoặc nạp hai lần", async function () {
    const { buyer, fund } = await loadFixture(opened);
    for (const value of [PRICE - 1n, PRICE + 1n])
      await expect(buyer.fundDeal(0, { value })).to.be.revertedWith("Wrong price");
    await fund();
    await expect(fund()).to.be.revertedWith("Invalid state");
  });

  it("Người thứ ba không có quyền thay Alice hay Bob", async function () {
    const { other, seller, fund } = await loadFixture(opened);
    await expect(other.fundDeal(0, { value: PRICE })).to.be.revertedWith("Buyer only");
    await fund();
    await expect(other.revealKey(0, key)).to.be.revertedWith("Seller only");
    await expect(other.claimTimeoutRefund(0)).to.be.revertedWith("Buyer only");
    await seller.revealKey(0, key);
    await expect(other.confirmDelivery(0)).to.be.revertedWith("Buyer only");
    await expect(other.dispute(0, cipher)).to.be.revertedWith("Buyer only");
    await expect(other.withdrawFunds(0, cipher)).to.be.revertedWith("Seller only");
  });

  it("Không bỏ qua bước hoặc trả tiền hai lần", async function () {
    const { seller, buyer, fund } = await loadFixture(opened);
    await expect(seller.revealKey(0, key)).to.be.revertedWith("Invalid state");
    await fund();
    await expect(buyer.confirmDelivery(0)).to.be.revertedWith("Invalid state");
    await seller.revealKey(0, key);
    await buyer.confirmDelivery(0);
    await expect(buyer.confirmDelivery(0)).to.be.revertedWith("Invalid state");
    await expect(seller.withdrawFunds(0, cipher)).to.be.revertedWith("Invalid state");
    await expect(buyer.dispute(0, cipher)).to.be.revertedWith("Invalid state");
  });

  it("Hai giao dịch độc lập, một hoàn và một thanh toán", async function () {
    const { seller, buyer, offer, fund } = await loadFixture(funded);
    await offer(encryptFile(original, generateSecretKey()));
    await fund(1);
    await seller.revealKey(0, key);
    await time.increase(TIMEOUT + 1);
    await buyer.claimTimeoutRefund(1);
    expect(await ethers.provider.getBalance(seller.target)).to.equal(PRICE);
    await buyer.confirmDelivery(0);
    expect(await ethers.provider.getBalance(seller.target)).to.equal(0);
  });

  for (const size of [1, 31, 32, 33, 64, 1025, MAX_BYTES]) {
    it("JS và Solidity cùng xác nhận tệp " + size + " byte", async function () {
      const { seller, offer, fund } = await loadFixture(deployment);
      const input = Buffer.alloc(size, 0xff);
      input[size-1] = 0;
      const e = encryptFile(input, key);
      await offer(e, { hash: sha256Hex(input) });
      await fund();
      await seller.revealKey(0, key);
      expect(verify(await seller.deals(0), ethers.getBytes(e.ciphertextHex)).decryptedBuffer).to.deep.equal(input);
      await time.increase(REVIEW + 1);
      await expect(seller.withdrawFunds(0, e.ciphertextHex)).to.emit(seller, "DealCompleted");
    });
  }
});
