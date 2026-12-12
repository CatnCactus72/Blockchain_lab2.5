# Hệ thống Mua bán Tệp tin Số Công bằng (Fair Digital File Exchange)

## 1. Yêu cầu môi trường
- Node.js >= 18.x
- npm >= 9.x

## 2. Cài đặt dự án
Khởi tạo thư mục dự án và cài đặt Hardhat cùng các thư viện cần thiết:
```bash
mkdir digital-file-exchange && cd digital-file-exchange
npm init -y
npm install --save-dev hardhat @nomicfoundation/hardhat-toolbox dotenv
npx hardhat init # Chọn "Create an empty hardhat.config.js"