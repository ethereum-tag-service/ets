void import("../../apps/channel-api/scripts/e2e/channel-api-e2e.ts").catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
