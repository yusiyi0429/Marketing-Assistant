// 客户经理名单，固定不随机，姓名是编的。
const SURNAMES = '王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕'.split('');
const GIVEN = ['嘉宁', '子涵', '文博', '雨桐', '思远', '佳怡', '明轩', '静怡', '浩然', '欣悦', '志强', '晓雯', '俊杰', '梦瑶', '建国', '海燕', '一鸣', '若曦', '振华',
  '丽娜', '泽宇', '诗雅', '国栋', '晨曦', '伟东', '美玲', '天佑', '书瑶', '启航', '云舒', '立新', '慧敏', '景行', '婉清', '承志', '秋月', '永康', '采薇', '向阳', '知夏', '长风'];
/** 以前的会话指着这三位，工号和姓名都不能变。 */
const FIRST = ['林晓', '周宁', '陈默'];
export const FIRST_MANAGER = '1001';

/** 每位名下 500 位客户，不够的也至少有前三位。工号从 1001 起。 */
export const managerCount = (customers: number): number => Math.max(FIRST.length, Math.ceil(customers / 500));

export const managers = (customers: number): { id: string; name: string }[] =>
  Array.from({ length: managerCount(customers) }, (_, i) => ({
    id: String(Number(FIRST_MANAGER) + i),
    // 姓有 40 个，名有 41 个，互质：两样一起往后数，1,640 位以内不重名
    name: FIRST[i] ?? SURNAMES[i % SURNAMES.length]! + GIVEN[i % GIVEN.length]!,
  }));
