#!/bin/bash
# Runs pytest and TypeScript compilation inside Docker containers
set -e
echo "Running Python & TypeScript tests in Docker containers..."
docker run --rm -e PYTHONDONTWRITEBYTECODE=1 -v "$(pwd)":/app -w /app python:3.10-slim bash -c "pip install -q pytest pyyaml && pytest tests/"
docker run --rm -v "$(pwd)":/app -w /app node:20-slim bash -c "npm run compile"
