/** 请求本身有问题，不是系统出错。message 给提要求的人看，客户经理或者模型；status 是 HTTP 状态码。 */
export class Rejected extends Error {
  readonly status: 400 | 403 | 404 | 409;

  constructor(status: Rejected['status'], message: string) {
    super(message);
    this.name = 'Rejected';
    this.status = status;
  }
}
