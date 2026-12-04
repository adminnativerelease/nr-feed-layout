export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendError(res, err) {
  res.status(err.status || 500).json({ error: err.message || 'Something went wrong' });
}
