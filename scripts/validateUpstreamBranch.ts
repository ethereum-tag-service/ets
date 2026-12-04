import { execSync } from "node:child_process";

function getCurrentBranch(): string {
  try {
    return execSync("git rev-parse --abbrev-ref HEAD", { encoding: "utf-8" }).trim();
  } catch {
    console.error("❌ Error: Unable to determine the current branch.");
    process.exit(1);
  }
}

function getUpstreamOf(branch: string): string | null {
  try {
    return execSync(`git rev-parse --abbrev-ref ${branch}@{u} 2>/dev/null`, { encoding: "utf-8" }).trim();
  } catch {
    return null;
  }
}

function notifyCheckoutRules(): void {
  console.log(`
🔔 **IMPORTANT: ETS PR RULES**
- All changes must be PR'ed to 'main' (the sole integration branch)
  `);
}

function setUpstream(branch: string, upstreamBranch: string): void {
  try {
    execSync(`git branch --set-upstream-to=origin/${upstreamBranch} ${branch}`);
    console.log(`✅ Upstream for branch "${branch}" has been set to "origin/${upstreamBranch}".`);
  } catch {
    console.error(`❌ Error: Unable to set upstream for branch "${branch}".`);
  }
}

function validateCommitRestrictions(): void {
  const branch = getCurrentBranch();

  // Skip validation for changeset release branch
  if (branch === "changeset-release/main") {
    return;
  }

  // Block direct commits to protected branches
  const protectedBranches = ["main"];
  if (protectedBranches.includes(branch)) {
    // Allow with HOTFIX=1 escape hatch
    if (process.env.HOTFIX) {
      console.log(`⚠️  Hotfix commit on '${branch}' (HOTFIX=1)`);
      return;
    }
    console.error(`
❌ Commit blocked: Direct commits to '${branch}' are not allowed.

Create a feature branch first:
  git checkout -b feature/my-change
  git branch --set-upstream-to origin/main

For hotfixes, use: HOTFIX=1 git commit ...
    `);
    process.exit(1);
  }

  const upstream = getUpstreamOf(branch);

  if (!upstream) {
    console.error(
      `❌ Error: The branch "${branch}" does not have an upstream set. Please set the upstream before committing.
To set an upstream branch, use:

  git branch --set-upstream-to origin/main
      `,
    );
    process.exit(1);
  }

  if (upstream !== "origin/main") {
    console.error(`
❌ Commit blocked: All branches must target 'main' as upstream.
Current upstream: ${upstream}

Please adjust your branch upstream:
  git branch --set-upstream-to origin/main
    `);
    process.exit(1);
  }
}

function handlePostCheckout(): void {
  const branch = getCurrentBranch();
  const upstream = getUpstreamOf(branch);

  if (!upstream) {
    setUpstream(branch, "main");
  }

  notifyCheckoutRules();
}

function handlePreCommit(): void {
  validateCommitRestrictions();
}

function main(): void {
  const hookType = Bun.argv[2]; // Pass 'post-checkout' or 'pre-commit' as the argument

  switch (hookType) {
    case "post-checkout":
      handlePostCheckout();
      break;
    case "pre-commit":
      handlePreCommit();
      break;
    default:
      console.error("❌ Error: Unknown hook type. Expected 'post-checkout' or 'pre-commit'.");
      process.exit(1);
  }
}

main();
