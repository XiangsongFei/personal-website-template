import { brandPage } from "./brand";
/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { handleResumeApi, isResumeApiPath, type ResumeApiEnv } from "./resume-api";

interface Env extends ResumeApiEnv {
  PUBLIC_HR_ENTRY?: 'hr';
  ASSETS: Fetcher;
  DB: D1Database;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

type CloudflareRequest = Request & {
  cf?: {
    country?: string;
  };
};

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (isResumeApiPath(url.pathname)) {
      return handleResumeApi(request, env);
    }

    if (url.pathname === "/api/locale") {
      const country = (request as CloudflareRequest).cf?.country ?? null;

      return Response.json(
        {
          country,
          locale: country === "CN" ? "zh" : "en",
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        },
      );
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    if (url.hostname !== "example-cv.com" && /^\/demo\/?$/.test(url.pathname)) {
      return new Response("Not found", {status: 404});
    }
    return brandPage(request, url, env.PUBLIC_HR_ENTRY === 'hr') ?? handler.fetch(request, env, ctx);
  },
};

export default worker;
