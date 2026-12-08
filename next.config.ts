import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  serverExternalPackages: ['jspdf', 'nodemailer', 'puppeteer-core', '@sparticuz/chromium'],
  // Offer letters read the HTML template + logo from disk and launch Chromium:
  // make sure Vercel ships those files with the offer-letter functions.
  outputFileTracingIncludes: {
    '/api/v1/admin/offer-letters/**': [
      './templates/offer-letter/**',
      './public/img/vyomi-brand-logo.png',
      './node_modules/@sparticuz/chromium/bin/**',
    ],
  },
  // Short link printed in the VR walkthrough QR code → standalone form in /public
  async rewrites() {
    return [{ source: '/vr', destination: '/vr-walkthrough.html' }];
  },
  async headers() {
    return [{ source: '/vr-walkthrough.html', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }];
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      html2canvas: false,
      canvg: false,
    };
    config.resolve.fallback = {
      ...config.resolve.fallback,
      html2canvas: false,
      canvg: false,
    };
    return config;
  },
  images: {
    /**
     * All imagery is served from /public once the approved assets land, so no
     * remote patterns are configured — the previous Unsplash allowance is gone
     * along with the stock photography it enabled.
     *
     * next/image generates AVIF and WebP derivatives at these widths, so a 4K
     * master is never sent to a phone.
     */
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [360, 480, 640, 828, 1080, 1280, 1600, 1920, 2560, 3840],
    imageSizes: [96, 160, 256, 384, 512, 768],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
};

export default nextConfig;
