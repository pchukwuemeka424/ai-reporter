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

/** A generated post failed validation, review or duplicate checks and was discarded. */
export class GenerationRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationRejectedError";
  }
}

/** Another post already occupies the requested date. */
export class DateTakenError extends UserError {
  constructor(date: string) {
    super(`A post already exists for ${date}`, 409);
    this.name = "DateTakenError";
  }
}
