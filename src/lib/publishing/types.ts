export class PublishRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishRejectedError";
  }
}

/** The request may have posted. A person must check before anything is sent again. */
export class PublishUnclearError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishUnclearError";
  }
}

export interface PublishResult {
  externalPostId: string;
  externalUrl: string;
}

export interface PublishRequest {
  platform: "facebook" | "linkedin";
  pageId: string;
  accessToken: string;
  text: string;
}

export type PublishAdapter = (request: PublishRequest) => Promise<PublishResult>;
