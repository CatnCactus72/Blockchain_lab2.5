require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const { SEPOLIA_RPC_URL, ALICE_PRIVATE_KEY, BOB_PRIVATE_KEY } = process.env;

module.exports = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {},
    sepolia: {
      url: SEPOLIA_RPC_URL || "",
      accounts:
        ALICE_PRIVATE_KEY && BOB_PRIVATE_KEY
          ? [ALICE_PRIVATE_KEY, BOB_PRIVATE_KEY]
          : [],
    },
  },
};