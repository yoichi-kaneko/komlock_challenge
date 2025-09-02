// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {KomlockLogoAirdrop} from "src/KomlockLogoAirdrop.sol";

contract KomlockLogoAirdropTest is Test {
    KomlockLogoAirdrop c;

    address user = address(0x1234);
    address other = address(0xBEEF);

    uint256 constant AMOUNT = 1; // basic requirement is 1
    string constant FIXED_URI = "ipfs://example-fixed-uri";

    bytes32 root;

    function setUp() public {
        // Construct a trivial Merkle tree with a single leaf for `user` and amount=1
        // For a single-leaf tree, a valid proof is an empty array and root == leaf
        bytes32 leaf = keccak256(abi.encodePacked(user, uint256(AMOUNT)));
        root = leaf;
        c = new KomlockLogoAirdrop(root, FIXED_URI);
    }

    function test_MerkleRootIsSet() public {
        assertEq(c.merkleRoot(), root, "merkle root mismatch");
    }

    function test_tokenURI_reverts_for_nonexistent_token() public {
        vm.expectRevert(bytes("nonexistent"));
        c.tokenURI(1);
    }

    function test_claim_success_mints_one_token_and_sets_uri() public {
        // user claims with correct amount and empty proof
        vm.startPrank(user);
        bytes32[] memory proof = new bytes32[](0);
        c.claim(AMOUNT, proof);
        vm.stopPrank();

        // Validate ownership and URI
        assertEq(c.ownerOf(1), user);
        assertEq(c.tokenURI(1), FIXED_URI);

        // Claimed count should be 1
        assertEq(c.claimed(user), 1);
    }

    function test_cannot_double_claim_when_amount_is_one() public {
        vm.startPrank(user);
        bytes32[] memory proof = new bytes32[](0);
        c.claim(AMOUNT, proof);
        vm.expectRevert(bytes4(keccak256("ExceedsAllowance()")));
        c.claim(AMOUNT, proof);
        vm.stopPrank();
    }

    function test_multi_claim_up_to_amount_then_revert() public {
        // Deploy a new instance where user has allowance = 3
        uint256 maxAmount = 3;
        bytes32 leaf = keccak256(abi.encodePacked(user, uint256(maxAmount)));
        KomlockLogoAirdrop c2 = new KomlockLogoAirdrop(leaf, FIXED_URI);
        bytes32[] memory proof = new bytes32[](0);

        vm.startPrank(user);
        c2.claim(maxAmount, proof); // 1st
        c2.claim(maxAmount, proof); // 2nd
        c2.claim(maxAmount, proof); // 3rd
        // 4th should revert
        vm.expectRevert(bytes4(keccak256("ExceedsAllowance()")));
        c2.claim(maxAmount, proof);
        vm.stopPrank();

        // Check claimed count and ownerships
        assertEq(c2.claimed(user), 3);
        assertEq(c2.ownerOf(1), user);
        assertEq(c2.ownerOf(2), user);
        assertEq(c2.ownerOf(3), user);
    }

    function test_invalid_proof_reverts_for_wrong_amount() public {
        // Wrong amount changes the leaf, so empty proof will not verify against root
        vm.startPrank(user);
        bytes32[] memory proof = new bytes32[](0);
        vm.expectRevert(bytes4(keccak256("InvalidProof()")));
        c.claim(2, proof);
        vm.stopPrank();
    }

    function test_invalid_proof_reverts_for_different_user() public {
        // Other user not in the tree (root bound to `user`), so verify should fail
        vm.startPrank(other);
        bytes32[] memory proof = new bytes32[](0);
        vm.expectRevert(bytes4(keccak256("InvalidProof()")));
        c.claim(AMOUNT, proof);
        vm.stopPrank();
    }
}
