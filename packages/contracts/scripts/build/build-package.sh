#!/bin/bash

# Assuming this script runs from /packages/contracts

# Generate deployments.ts from Ignition deployments
echo "Generating Ignition exports..."
tsx scripts/build/generate-ignition-exports.ts

# Extract ABIs from Hardhat artifacts (skips gracefully if artifacts missing)
echo "Extracting ABIs..."
tsx scripts/build/extract-abis.ts

# Clean the dist directory
echo "Cleaning the dist directory..."
pnpm run clean

# Compile TypeScript files
echo "Compiling TypeScript files..."
tsup --config tsup.config.ts

cp -R contracts/interfaces dist/interfaces
cp -R contracts/channels/interfaces dist/interfaces/channels

echo "Package build completed successfully!"
