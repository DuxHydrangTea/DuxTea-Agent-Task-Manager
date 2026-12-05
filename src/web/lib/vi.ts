export const PRIORITY_VI: Record<string, string> = {
  urgent: "Khẩn cấp",
  high: "Cao",
  medium: "Trung bình",
  low: "Thấp",
};

export const PLAN_STATUS_VI: Record<string, string> = {
  draft: "Bản nháp",
  awaiting: "Chờ duyệt",
  approved: "Đã duyệt",
  implemented: "Đã triển khai",
  "implemented-deviations": "Đã triển khai (có điều chỉnh)",
  superseded: "Đã thay thế",
};

export const PERM_VI: Record<string, string> = {
  create: "tạo công việc",
  edit: "chỉnh sửa công việc",
  move: "di chuyển giữa các cột",
  finish: "chuyển thẳng sang cột hoàn thành",
  close: "đóng công việc (không thực hiện)",
  comment: "bình luận",
  delete: "xóa công việc",
};

export const THEME_VI: Record<string, string> = {
  system: "Hệ thống",
  light: "Sáng",
  dark: "Tối",
};

export const ROLE_VI: Record<string, string> = {
  "": "Thông thường",
  pending_merge: "Chờ merge",
  done: "Hoàn thành",
  closed: "Đóng / Hủy",
};

export const ACCENT_VI: Record<string, string> = {
  Blue: "Xanh dương",
  Indigo: "Chàm",
  Violet: "Tím",
  Pink: "Hồng",
  Rose: "Đỏ hồng",
  Orange: "Cam",
  Amber: "Hổ phách",
  Emerald: "Ngọc lục bảo",
  Teal: "Xanh mòng két",
  Sky: "Xanh da trời",
  Grey: "Xám",
};

const ACTION_MAP_VI: Record<string, string> = {
  created: "đã tạo",
  "created task": "đã tạo công việc",
  "created project": "đã tạo dự án",
  moved: "đã chuyển",
  updated: "đã cập nhật",
  edited: "đã sửa",
  commented: "đã bình luận",
  code_mode_applied: "đã duyệt và áp dụng đề xuất cho",
  "commented on": "đã bình luận",
  "joined as an agent": "đã tham gia với vai trò agent",
  merged: "đã merge",
  finished: "đã hoàn tất",
  closed: "đã đóng",
  reopened: "đã mở lại",
  deleted: "đã xóa",
  checked: "đã đánh dấu",
  unchecked: "đã bỏ đánh dấu",
  resolved: "đã xử lý",
  "updated plan": "đã cập nhật kế hoạch",
  "approved plan": "đã duyệt kế hoạch",
  "updated settings": "đã cập nhật cài đặt",
  "updated columns": "đã cập nhật cột",
  "updated members": "đã cập nhật thành viên",
  "updated labels": "đã cập nhật nhãn",
  "renamed label": "đã đổi tên nhãn",
  "renamed project": "đã đổi tên dự án",
  "imported board": "đã nhập dữ liệu bảng",
  "cleared tasks": "đã xóa toàn bộ công việc",
};

export function priorityLabel(p: string): string {
  return PRIORITY_VI[p] ?? p;
}

export function planStatusLabel(s: string): string {
  return PLAN_STATUS_VI[s] ?? s;
}

export function permLabel(k: string, fallback = k): string {
  return PERM_VI[k] ?? fallback;
}

export function themeLabel(m: string): string {
  return THEME_VI[m] ?? m;
}

export function roleLabel(r: string): string {
  return ROLE_VI[r] ?? r;
}

export function accentLabel(name: string): string {
  return ACCENT_VI[name] ?? name;
}

export function actionLabel(action: string): string {
  return ACTION_MAP_VI[action] ?? action;
}

export function viaLabel(via: string): string {
  if (via === "ui") return "giao diện";
  if (via === "mcp") return "MCP";
  if (via === "file") return "tệp tin";
  return via;
}

export function relativeActivityTime(time: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return "vừa xong";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} phút trước`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} giờ trước`;
  return `${Math.floor(seconds / 86_400)} ngày trước`;
}
