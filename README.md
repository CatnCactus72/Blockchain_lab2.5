# Lab 2.5 · Mua bán tệp số bằng ETH

Alice bán một tệp từ **1 đến 32.768 byte**. Bob biết trước `d = SHA256(m)` và chỉ chấp nhận đúng chuỗi byte đó. Hợp đồng Ethereum giữ tiền, kiểm tra bằng chứng khi có bất đồng và cho Bob đòi tiền khi Alice trễ hạn.

Bản này thay đổi ABI và định dạng bản mã. Hãy triển khai hợp đồng mới. Dùng ví thử nghiệm nhận được ETH và tệp mẫu không nhạy cảm. Xem [mã LaTeX của báo cáo](report/main.tex). Bản ZIP nội bộ có thêm PDF tại `output/pdf/Bao-cao-Lab-2.5.pdf`.

## 1. Chạy nhanh

Mở terminal ở thư mục có `package.json`. Môi trường đã thử gồm Node.js 22.20.0, Hardhat 2.30.0 và Solidity 0.8.20. Cần Internet lúc cài thư viện và tải trình biên dịch lần đầu. Nếu PowerShell chặn `npm.ps1`, thay `npm` bằng `npm.cmd`.

```sh
npm ci
npm run compile
npm test
npm run demo -- success sample.txt
npm run demo -- fraud sample.txt
npm run demo -- timeout sample.txt
npm run demo -- silent sample.txt
npm run gas
```

Mỗi lần chạy demo tạo mạng Hardhat riêng, dùng ETH giả lập và in mã giao dịch cùng gas. Không cần .env. Thay sample.txt bằng đường dẫn tệp bất kỳ trong giới hạn, đặt trong dấu nháy kép nếu có khoảng trắng. Không truyền tệp thì dùng sample.txt.

| Kịch bản | Hành vi | Kết quả |
|---|---|---|
| success | Bob kiểm tra, lưu tệp và xác nhận | Completed, Alice nhận 0,001 ETH |
| fraud | Alice thay một bit nhưng vẫn cam kết d đã thỏa thuận | Refunded, Bob nhận lại 0,001 ETH |
| timeout | Alice không gửi khóa, tăng thời gian mạng thử thêm 601 giây | Refunded sau yêu cầu của Bob |
| silent | Bob không xác nhận, Alice đợi 301 giây và nộp bản mã đúng | Completed, Bob vẫn có thể giải mã |

Demo lưu dưới `.trade/<kịch bản>-<mã ngẫu nhiên>/`. Trong hai trường hợp thành công, chương trình so sánh từng byte của `received.bin` với tệp đầu vào. Các trường hợp hoàn tiền không tạo tệp nhận. **Không chia sẻ thư mục này** vì có khóa của Alice. Demo một máy mô phỏng cả hai bên. Quy trình tách vai ở mục 2.

## 2. Tự thao tác trên localhost

Terminal A chạy `npm run chain`, đợi thông báo RPC lắng nghe ở 127.0.0.1:8545 và giữ cửa sổ mở. Terminal B chạy PowerShell như sau. Ví số 0 và 1 là hai ví thử mặc định của Hardhat. Đối chiếu với địa chỉ in ra khi deploy.

```powershell
npm run trade -- localhost deploy
$alice = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
$bob = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
$d = node scripts/cli.js localhost hash sample.txt
npm run trade -- localhost sell sample.txt $bob .trade/order1
npm run trade -- localhost status 0
npm run trade -- localhost fund 0 .trade/order1/cipher.bin $alice $d
npm run trade -- localhost reveal 0 .trade/order1/key.txt
npm run trade -- localhost receive 0 .trade/order1/cipher.bin .trade/bob.txt
npm run trade -- localhost status 0
Get-FileHash sample.txt, .trade/bob.txt
```

- Sau khi deploy, địa chỉ được lưu trong `.trade/localhost.txt`. Khởi động lại node sẽ mất trạng thái. Khi chạy lại, chọn thư mục mới, tệp đầu ra mới và thay 0 bằng ID từ lệnh sell.
- Alice dùng sell, chuyển riêng **cipher.bin** qua kênh kín cho Bob và giữ **key.txt**. Không gửi thư mục chứa cả hai. Trong demo hai vai dùng chung đường dẫn để tiện thao tác.
- Bob lấy d dạng 0x và 64 chữ số hex từ nguồn tin cậy trước khi mua. Lệnh hash ở trên mô phỏng bước này với tệp mẫu. Không dùng giá trị do người bán tự khai làm chuẩn. Bob phải đối chiếu đúng hợp đồng, giá 0,001 ETH, hạn gửi khóa 600 giây và thời gian xem xét 300 giây.
- fund kiểm tra điều khoản và bản mã trước khi nạp. Bob phải giữ bản sao đến khi kết thúc. Alice chờ tiền được xác nhận rồi gửi khóa sớm. CLI dừng khi còn tối đa 90 giây theo khối mới nhất để giảm rủi ro gửi trễ.
- receive giải mã, so sánh SHA-256, ghi tệp mới rồi mới xác nhận. Nếu ghi thành công nhưng giao dịch lỗi, kiểm tra status và chạy lại receive với đường dẫn đầu ra khác. Nếu đã Completed thì receive chỉ lưu tệp.
- Các nhánh dưới đây dùng thay cho bước tương ứng, không chạy nối tiếp trên giao dịch đã kết thúc.

| Tình huống | Lệnh mẫu trên localhost |
|---|---|
| Alice chưa gửi khóa và đã quá 600 giây từ lúc nạp | `npm run trade -- localhost refund 0` |
| Bob nhận tệp sai sau khi có khóa | `npm run trade -- localhost dispute 0 .trade/order1/cipher.bin` |
| Bob im lặng quá 300 giây sau khi có khóa | `npm run trade -- localhost withdraw 0 .trade/order1/cipher.bin` |

Hạn được tính theo thời gian khối. Trên node local thủ công, có thể dùng `npx hardhat console --network localhost` rồi gọi `await network.provider.send("evm_increaseTime", [601])` và `await network.provider.send("evm_mine")` để chuyển thời gian sau khi nạp. Dùng 301 thay cho 601 nếu đang ở bước chờ Bob. Các demo tự động đã thực hiện bước tăng thời gian.

## 3. Tùy chọn Sepolia

Chỉ dùng ETH thử nghiệm. Bản nộp được kiểm thử trên Hardhat local. Chưa có kết quả Sepolia.

1. Sau khi biên dịch, sao chép `.env.example` thành `.env` trên máy từng người. Điền SEPOLIA_RPC_URL và khóa riêng của vai tương ứng ALICE_PRIVATE_KEY hoặc BOB_PRIVATE_KEY. Không gửi khóa cho nhau. Mỗi ví cần đủ ETH thử nghiệm để trả gas, Bob cần thêm tiền mua.
2. Alice chạy `npm run trade -- sepolia deploy`. Hai bên xác minh hợp đồng và đặt CONTRACT_ADDRESS trong .env. Bob cần kiểm tra mã đã triển khai đúng bản đã thỏa thuận.
3. Dùng các lệnh mục 2 với sepolia thay cho localhost, địa chỉ ví thử thực tế, ID đúng và đường dẫn cục bộ của mỗi bên. Chờ giao dịch được xác nhận, kiểm tra status sau mỗi bước. Không thể tăng thời gian mạng công cộng.
4. Nếu cả hai ví thử do cùng một người quản lý, có thể đặt cả hai khóa trong .env và chạy `npx hardhat run scripts/demoSepolia.js --network sepolia` cho một giao dịch thành công. Tệp mặc định là sample.txt, có thể đặt DEMO_FILE. Thao tác này thực sự sử dụng ETH thử nghiệm.

## 4. Mã nguồn và giới hạn

- `contracts/DigitalFileExchange.sol` quản lý trạng thái và ETH. `utils/cryptoHelper.js` xử lý byte. `scripts/exchange.js` dùng chung các kiểm tra của CLI và demo.
- `test/DigitalFileExchange.test.js` có 22 kiểm thử. `scripts/gas.js` đo biên lai giao dịch thật trên mạng giả lập với dữ liệu cố định. Ở 32 KiB, hai nhánh phải xác minh trên chuỗi tốn khoảng 1,83 triệu gas.
- Khi Bob im lặng, Alice chỉ được rút bằng bản mã hợp lệ sau thời gian xem xét. Bob vẫn có thể khiếu nại tệp sai sau mốc đó. Hoàn tiền trả lại đúng giá mua, không bao gồm phí gas. Hợp đồng không tự gửi giao dịch thay người dùng.
- Khóa công khai trên chuỗi. Khi một bên nộp bản mã để phân xử, người khác có thể khôi phục tệp. Giao dịch gửi khóa bị trễ hoặc thất bại vẫn có thể lộ khóa trên mạng công khai. Hệ thống giả định giao dịch gửi khóa được ghi nhận đúng hạn, kênh chuyển bản mã riêng tư và mỗi giao dịch dùng khóa mới.
- Chỉ dùng cho bài thực hành. Không dùng dữ liệu thật cần giữ bí mật, ví chứa tài sản thật hoặc đưa .env, .trade, node_modules vào bài nộp.

## 5. Biên dịch báo cáo

- Trong VS Code với LaTeX Workshop, mở `report/main.tex`, chọn XeLaTeX hoặc chạy hai lần `xelatex -interaction=nonstopmode -halt-on-error main.tex` từ thư mục report. Lần thứ hai cập nhật mục lục và số trang trong main.pdf.
- Trên Overleaf, tạo dự án trống, tải main.tex lên, chọn Compiler là XeLaTeX rồi Recompile. Mã nguồn dùng phông TeX Gyre Termes và TeX Gyre Heros và không cần tệp hình phụ.
- Bản Git ẩn thông tin cá nhân. Bản nội bộ dùng thêm `report/members.local.tex` đặt cạnh `main.tex`. Nếu dùng Overleaf, nhập trực tiếp ZIP Overleaf hoặc tải cả hai tệp .tex lên cùng thư mục. Sau khi sửa, kiểm tra số trang không quá 10 và cập nhật bản PDF trong output/pdf trước khi đóng gói.
