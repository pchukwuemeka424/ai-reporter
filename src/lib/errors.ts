/** An error whose message is safe and useful to show to the person using the app. */
export class UserError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "UserError";
    this.status = status;
  }
}

/** The topic cannot be used (weak or missing evidence). The run should try another one. */
export class TopicRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TopicRejectedError";
  }
}
