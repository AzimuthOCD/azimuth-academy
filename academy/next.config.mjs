/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // next dev (16.5+) writes an AGENTS.md of its own into the app directory and
  // keeps re-adding it. Project rules for agents live in the repo's CLAUDE.md,
  // and one source of truth is the point, so both generators are off.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
