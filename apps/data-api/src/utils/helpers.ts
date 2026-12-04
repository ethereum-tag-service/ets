import { BigInt as GraphBigInt } from "@graphprotocol/graph-ts/index";
/*
 * constants for common BigInt numbers
 */
export const ONE = GraphBigInt.fromI32(1);
export const ZERO = GraphBigInt.fromI32(0);

export function toLowerCase(input: string): string {
  let lowerString = "";
  for (let i = 0; i < input.length; i++) {
    // @ts-ignore
    const inputCharAtIndex: i32 = input.charCodeAt(i);
    // @ts-ignore
    let lowercaseChar: i32;
    // A is char code 65 and Z is 90. If the char code is in this range, add 32 to make it lower case
    if (inputCharAtIndex >= 65 && inputCharAtIndex <= 90) {
      lowercaseChar = inputCharAtIndex + 32;
    } else {
      lowercaseChar = inputCharAtIndex;
    }

    lowerString = lowerString.concat(String.fromCharCode(lowercaseChar));
  }

  return lowerString;
}

/**
 * Removes control characters from text that an account supplied in an event:
 * C0 controls (U+0000 to U+001F), DEL (U+007F) and C1 controls (U+0080 to
 * U+009F).
 *
 * U+0000 cannot be stored in a Postgres text column. graph-node removes it
 * from every string a mapping hands back (`FromAscObj<AscString>`, since
 * 0.19.0); removing it here makes the stored value independent of that. The
 * other control characters (tab, line feed, carriage return, escape, the C1
 * control sequence introducer U+009B, ...) are storable but have no use in a
 * single-line value and can corrupt logs and terminals that print it.
 *
 * Everything else is kept as it is: bidirectional and other format
 * characters, and U+FFFD, which graph-node puts in place of bytes that are
 * not valid UTF-8 when it decodes the event.
 */
export function stripControlCharacters(input: string): string {
  let clean = "";
  let runStart = 0;
  for (let i = 0; i < input.length; i++) {
    const code: i32 = input.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      clean = clean.concat(input.substring(runStart, i));
      runStart = i + 1;
    }
  }
  if (runStart == 0) return input;
  return clean.concat(input.substring(runStart));
}

/*
 * NftMetadata represents the concept of ERC721 NFT Metadata
 *
 * nftName name of the asset
 * nftDescription description of the asset
 * nftImage URI to the asset image
 */
export class NftMetadata {
  nftName: string;
  nftDescription: string;
  nftImage: string;

  constructor(nftName: string, nftDescription: string, nftImage: string) {
    this.nftName = nftName;
    this.nftDescription = nftDescription;
    this.nftImage = nftImage;
  }
}

export function getIpfsHash(uri: string | null): string | null {
  if (uri != null) {
    const parts = uri.split("/");
    const hash = parts.length > 0 ? parts[parts.length - 1] : null;

    // Check if hash is not null and starts with "Qm"
    // biome-ignore lint/complexity/useOptionalChain: <explanation>
    if (hash !== null && hash.startsWith("Qm")) {
      return hash;
    }
  }

  return null;
}
