import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@libsql/client", "libsql", "unpdf", "pdf-lib", "nodemailer"],
  devIndicators: false,
};
export default config;
