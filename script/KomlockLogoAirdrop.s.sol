// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Script.sol";
import {KomlockLogoAirdrop} from "src/KomlockLogoAirdrop.sol";

contract KomlockLogoAirdropScript is Script {
    function run() external {
        // 環境変数から読み取り
        // ROOT は 0x 付き32バイト hex（dist/root.jsonの値）
        bytes32 root = vm.envBytes32("ROOT");
        string memory fixedURI = vm.envString("FIXED_URI");

        vm.startBroadcast();
        KomlockLogoAirdrop c = new KomlockLogoAirdrop(root, fixedURI);
        vm.stopBroadcast();

        console2.log("Deployed KomlockLogoAirdrop at:", address(c));
        console2.logBytes32(c.merkleRoot());
    }
}
