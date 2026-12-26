"use client";

import { useEffect, useState } from "react";

const LATEST_VERSION_FALLBACK = "v0.1.31";
export const RELEASES_URL = "https://github.com/x21labs/beam/releases";
const CDN_MANIFEST_URL = "/downloads/latest.json";
const GITHUB_LATEST_RELEASE_URL = "https://api.github.com/repos/x21labs/beam/releases/latest";

interface Release {
  tag_name: string;
  assets: { name: string; id?: number }[];
  source: "cdn" | "github";
}

export function getInstallerUrl(release: Release | undefined, suffix: string, fallbackToDirect = false): {
  href: string;
  hasInstaller: boolean;
} {
  if (release) {
    const name = `Beam-${release.tag_name.slice(1)}-${suffix}`;
    const asset = release.assets.find((item) => item?.name === name);
    if (asset) {
      const base = release.source === "cdn" ? "/downloads" : `${RELEASES_URL}/download`;
      // Older cached manifests omit the GitHub asset ID.
      const revision = Number.isSafeInteger(asset.id) ? `?rev=${asset.id}` : "";
      return { href: `${base}/${release.tag_name}/${name}${revision}`, hasInstaller: true };
    }
  }
  if (!release && fallbackToDirect) {
    return {
      href: `/downloads/latest/${suffix}?v=${LATEST_VERSION_FALLBACK}`,
      hasInstaller: true,
    };
  }
  return {
    href: `${RELEASES_URL}/latest`,
    hasInstaller: false,
  };
}

let cachedRelease: Release | undefined;
let inflight: Promise<Release | undefined> | undefined;

async function fetchReleaseFrom(url: string, source: "cdn" | "github"): Promise<Release | undefined> {
  try {
    const response = await fetch(url);
    if (!response.ok) return undefined;
    const data: Partial<Release> = await response.json();
    if (typeof data.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(data.tag_name) && Array.isArray(data.assets)) {
      return {
        tag_name: data.tag_name,
        assets: data.assets,
        source,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function fetchLatestRelease(): Promise<Release | undefined> {
  if (cachedRelease) return Promise.resolve(cachedRelease);
  if (!inflight) {
    inflight = fetchReleaseFrom(CDN_MANIFEST_URL, "cdn")
      .then((cdnRelease) => cdnRelease ?? fetchReleaseFrom(GITHUB_LATEST_RELEASE_URL, "github"))
      .then((release) => {
        if (release) cachedRelease = release;
        return release;
      });
  }
  return inflight;
}

export function useLatestRelease() {
  const [release, setRelease] = useState<Release | undefined>(cachedRelease);

  useEffect(() => {
    let active = true;
    void fetchLatestRelease().then((data) => {
      if (active && data) setRelease(data);
    });
    return () => {
      active = false;
    };
  }, []);

  return {
    release,
    version: release?.tag_name ?? LATEST_VERSION_FALLBACK,
  };
}
