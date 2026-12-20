/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // `npm run dev` on its own: forward /api to a locally running FastAPI
  // (uvicorn on :8000). In production and under `vercel dev`, Vercel routes
  // /api to the backend service before a request ever reaches Next.js.
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    const target = process.env.LOCAL_API_URL ?? "http://localhost:8000";
    return [{ source: "/api/:path*", destination: `${target}/api/:path*` }];
  },
};

export default nextConfig;
