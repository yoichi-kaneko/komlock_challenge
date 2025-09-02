// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "openzeppelin-contracts/contracts/token/ERC721/ERC721.sol";
import {MerkleProof} from "openzeppelin-contracts/contracts/utils/cryptography/MerkleProof.sol";
import {Ownable} from "openzeppelin-contracts/contracts/access/Ownable.sol";

    error ExceedsAllowance();
    error InvalidProof();

contract KomlockLogoAirdrop is ERC721, Ownable {
    bytes32 public immutable merkleRoot;
    mapping(address => uint256) public claimed; // number of tokens already claimed by address
    uint256 public nextTokenId = 1;
    string private _fixedURI;

    event Claimed(address indexed to, uint256 firstTokenId, uint256 amount);

    constructor(bytes32 root, string memory fixedURI) ERC721("Komlock Logo", "KLOGO") Ownable(msg.sender) {
        merkleRoot = root;
        _fixedURI = fixedURI;
    }

    function claim(uint256 amount, bytes32[] calldata proof) external {
        bytes32 leaf = keccak256(abi.encodePacked(msg.sender, amount));
        bool ok = MerkleProof.verify(proof, merkleRoot, leaf);
        if (!ok) revert InvalidProof();

        uint256 already = claimed[msg.sender];
        if (already >= amount) revert ExceedsAllowance();

        claimed[msg.sender] = already + 1;
        _safeMint(msg.sender, nextTokenId++);
        emit Claimed(msg.sender, nextTokenId - 1, 1);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        require(_ownerOf(tokenId) != address(0), "nonexistent");
        return _fixedURI;
    }
}
