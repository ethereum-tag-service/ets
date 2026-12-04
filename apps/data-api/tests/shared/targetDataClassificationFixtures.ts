/**
 * AssemblyScript copy of the pinned `targetDataClassificationFixtures` rows
 * from `packages/channel-api-types/src/targetDataFixtures.ts` (fixture
 * version 2). AssemblyScript tests cannot import that TypeScript package, so
 * the rows are copied here byte-for-byte; the Node drift test
 * `scripts/verify-classification-fixtures.test.mjs` fails if this copy ever
 * diverges from the canonical package export.
 *
 * Classifications map the package's lowercase values to the schema enum:
 * valid → VALID, malformed → MALFORMED, unknown → UNKNOWN.
 *
 * KEEP THE LITERAL `new ClassificationFixture(...)` FORMAT: the drift test
 * parses these exact call expressions.
 */

export class ClassificationFixture {
  name: string;
  targetDataVersion: i32;
  targetData: string;
  expectedClassification: string;

  constructor(name: string, targetDataVersion: i32, targetData: string, expectedClassification: string) {
    this.name = name;
    this.targetDataVersion = targetDataVersion;
    this.targetData = targetData;
    this.expectedClassification = expectedClassification;
  }
}

export function targetDataClassificationFixtures(): ClassificationFixture[] {
  const fixtures = new Array<ClassificationFixture>();
  fixtures.push(
    new ClassificationFixture(
      "valid-generic-web",
      1,
      "0x7b22636f6e74656e74446967657374223a227a516d51366e4c4a766e3356387a57694d51614b386564557a354636753552557a6979747772355a5a653879586b65222c22636f6e74656e7454797065223a22746578742f68746d6c222c226465736372697074696f6e223a22412070726f746f636f6c20666f7220617474726962757461626c652c206f6e636861696e2074616767696e672e222c22696d616765223a22697066733a2f2f62616679626569676479727a74782f6578616d706c652e706e67222c226c616e6775616765223a22656e222c227075626c69736865644174223a22323032362d31302d32335430353a33303a30305a222c2273656d616e74696354797065223a2268747470733a2f2f736368656d612e6f72672f41727469636c65222c227469746c65223a22457468657265756d205461672053657276696365227d",
      "VALID",
    ),
  );
  fixtures.push(
    new ClassificationFixture(
      "valid-a2a-unknown-extension",
      1,
      "0x7b22636f6e74656e74446967657374223a227a516d627644713131515a414a6661334a4d73547039324c4e67485872316a657861554e643639596943566a6d5847222c22636f6e74656e7454797065223a226170706c69636174696f6e2f6a736f6e222c226465736372697074696f6e223a22416e206167656e7420746861742072657365617263686573206d61726b65747320616e642072657475726e732063697465642073756d6d61726965732e222c22657874656e73696f6e73223a7b2268747470733a2f2f6167656e742e6578616d706c652f736368656d61732f6574732d6361706162696c69746965732f7631223a7b226361706162696c6974696573223a5b226d61726b65742d7265736561726368222c2273756d6d6172697a6174696f6e225d2c226f70657261746f72223a226469643a7765623a6167656e742e6578616d706c65227d7d2c2273656d616e74696354797065223a2268747470733a2f2f736368656d612e6f72672f536f6674776172654170706c69636174696f6e222c227469746c65223a224d61726b6574205265736561726368204167656e74227d",
      "VALID",
    ),
  );
  fixtures.push(
    new ClassificationFixture(
      "valid-unicode-preserved",
      1,
      "0x7b226465736372697074696f6e223a22636166c3a9222c227469746c65223a22e69db1e4baac20f09f9bb0efb88f227d",
      "VALID",
    ),
  );
  fixtures.push(new ClassificationFixture("truncated-json-0x7b", 1, "0x7b", "MALFORMED"));
  fixtures.push(
    new ClassificationFixture(
      "duplicate-core-key",
      1,
      "0x7b227469746c65223a2261222c227469746c65223a2262227d",
      "MALFORMED",
    ),
  );
  fixtures.push(
    new ClassificationFixture(
      "escaped-duplicate-core-key",
      1,
      "0x7b227469746c65223a2261222c225c753030373469746c65223a2262227d",
      "MALFORMED",
    ),
  );
  fixtures.push(
    new ClassificationFixture(
      "duplicate-key-inside-extension",
      1,
      "0x7b22657874656e73696f6e73223a7b2268747470733a2f2f6167656e742e6578616d706c652f736368656d61732f7631223a7b2261223a312c2261223a327d7d7d",
      "MALFORMED",
    ),
  );
  fixtures.push(new ClassificationFixture("unknown-version-2", 2, "0x7b", "UNKNOWN"));
  fixtures.push(
    new ClassificationFixture(
      "number-outside-f64-range",
      1,
      "0x7b22657874656e73696f6e73223a7b2268747470733a2f2f6167656e742e6578616d706c652f736368656d61732f7631223a7b226e223a31653939397d7d7d",
      "MALFORMED",
    ),
  );
  fixtures.push(
    new ClassificationFixture(
      "nesting-depth-over-128",
      1,
      "0x7b22657874656e73696f6e73223a7b2268747470733a2f2f6167656e742e6578616d706c652f736368656d61732f7631223a5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d5d7d7d",
      "MALFORMED",
    ),
  );
  return fixtures;
}
