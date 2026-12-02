// Registry: platformId -> [Server 1, Server 2]
import { tiktokProviders } from "./tiktok.js";
import { instagramProviders } from "./instagram.js";
import { youtubeProviders } from "./youtube.js";
import { twitterProviders } from "./twitter.js";
import { facebookProviders } from "./facebook.js";
import { pinterestProviders } from "./pinterest.js";
import { redditProviders } from "./reddit.js";
import { bilibiliProviders } from "./bilibili.js";
import { genericProviders, threadsProviders } from "./generic.js";
import { demoProviders } from "./demo.js";

export function buildRegistry({ demo = false } = {}) {
  const reg = new Map([
    ["tiktok", tiktokProviders],
    ["instagram", instagramProviders],
    ["youtube", youtubeProviders],
    ["twitter", twitterProviders],
    ["facebook", facebookProviders],
    ["threads", threadsProviders],
    ["pinterest", pinterestProviders],
    ["reddit", redditProviders],
    ["bilibili", bilibiliProviders],
    ["generic", genericProviders],
  ]);
  if (demo) reg.set("demo", demoProviders);
  return reg;
}
