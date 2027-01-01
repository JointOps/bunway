/** A promise whose rejection goes to `report` when nobody has asked for the result by then. */
export class ReportedPromise<T = void> extends Promise<T> {
  static override get [Symbol.species]() { return Promise; }
  private used = false;

  constructor(work: Promise<T>, report: (err: unknown) => void) {
    super((resolve, reject) => { work.then(resolve, reject); });
    super.then(undefined, (err) => {
      // "await" and "return" attach themselves a moment after the call
      setImmediate(() => { if (!this.used) report(err); });
    });
  }

  override then<A = T, B = never>(
    onFulfilled?: ((value: T) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: any) => B | PromiseLike<B>) | null
  ): Promise<A | B> {
    this.used = true;
    return super.then(onFulfilled, onRejected);
  }
}
