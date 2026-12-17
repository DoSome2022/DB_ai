const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
    : []),
  { key: "Content-Security-Policy-Report-Only", value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'" },
]

// 註：package.json "type": "module"，Next 16 要求 .js/.mjs/.ts 組態 → ESM 語法
export default {
  output: "standalone",
  // ioredis 含動態 require，Turbopack 打包會破壞其執行期解析 → 保持外部
  serverExternalPackages: ["ioredis"],
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }]
  },
}
