[![M8ven Verified](https://m8ven.ai/badge/mcp/pnthuc-fit-hcmus-mcp-zc9s3g?variant=verified&v=78eb96e0b3b17acce0632304c3351c26)](https://m8ven.ai/mcp/pnthuc-fit-hcmus-mcp-zc9s3g?s=readme)

# FIT@HCMUS Moodle MCP Server

MCP (**Model Context Protocol**) Server dành cho hệ thống quản lý học tập **Moodle Khoa Công nghệ Thông tin – Trường ĐH Khoa học Tự nhiên, ĐHQG-HCM** (`https://courses.fit.hcmus.edu.vn/`).

Server giao tiếp qua chuẩn `stdio` và khai thác trực tiếp **Moodle Mobile Web Service (`moodle_mobile_app`)**, giúp các AI Agent (Antigravity, Claude Desktop, Cursor, VS Code Copilot...) tra cứu môn học, đề cương, tải slide/đề Lab, theo dõi deadline bài tập, xem bảng điểm và đọc thông báo diễn đàn bằng tiếng Việt (múi giờ `GMT+7`).

---

## Tính năng nổi bật

- **Hỗ trợ đầy đủ tài khoản SSO của trường** (`@student.hcmus.edu.vn` Microsoft / Google) lẫn tài khoản FIT qua 3 phương thức xác thực (`wstoken`, `MoodleSession` cookie, `username`/`password`).
- **21 công cụ MCP chuyên biệt** bao phủ toàn bộ nhu cầu học tập: Môn học, Đề cương & Tài liệu, Tải tệp (`pluginfile.php`), **Nộp bài tập trực tiếp** (`/webservice/upload.php` + `mod_assign_save_submission`), Trạng thái nộp bài (cá nhân & nhóm), Lịch Deadline (`GMT+7` kèm đếm ngược), Bảng điểm chi tiết, Diễn đàn Thông báo, Quiz và Thông báo hệ thống.
- **Chuyển đổi HTML -> Markdown gọn sạch**, giữ nguyên liên kết, định dạng và tệp đính kèm, tiết kiệm context token cho LLM.
- **Bảo mật**: Tự động lưu khóa xác thực cục bộ tại `~/.fit-hcmus-mcp/credentials.json` (`0600`) và chặn rò rỉ token ra ngoài domain `courses.fit.hcmus.edu.vn`.

---

## 1. Cài đặt & Biên dịch

Yêu cầu **Node.js >= 20**.

```bash
git clone https://github.com/pnthuc/fit-hcmus-mcp.git
cd fit-hcmus-mcp
npm install
npm run build
```

Chạy kiểm thử tích hợp:

```bash
npm test
```

---

## 2. Cách lấy thông tin xác thực (Hỗ trợ cả SSO Microsoft / Google)

### Cách 1: Dùng Security Key `wstoken` (Khuyên dùng – Ổn định nhất)
1. Đăng nhập vào `https://courses.fit.hcmus.edu.vn/` trên trình duyệt (bằng Microsoft, Google hoặc tài khoản FIT).
2. Truy cập trang **Khóa bảo mật (Security keys)**:
   👉 `https://courses.fit.hcmus.edu.vn/user/managetoken.php`
   *(hoặc bấm Avatar góc phải trên -> **Tùy chọn / Preferences** -> **Khóa bảo mật / Security keys**)*.
3. Ở dòng **Moodle mobile web service**, bấm **Tái lập (Reset)** -> xác nhận để hiển thị chuỗi khóa 32 ký tự (trên Moodle 4.x khóa chỉ hiển thị một lần ngay sau khi tạo/tái lập), copy chuỗi này điền vào `FIT_MOODLE_TOKEN` hoặc gọi tool `fit_login(token="...")` ngay trong khung chat.

### Cách 2: Dùng Cookie `MoodleSession` từ trình duyệt
- Mở DevTools (`F12`) trên trang `courses.fit.hcmus.edu.vn` -> tab **Application** -> **Cookies** -> copy giá trị của `MoodleSession`.
- Điền vào `FIT_MOODLE_COOKIE` hoặc gọi `fit_login(cookie="...")`.

### Cách 3: Dùng Tài khoản & Mật khẩu Moodle trực tiếp
- Dành cho tài khoản có mật khẩu cục bộ trên Moodle (không qua SSO): điền `FIT_MOODLE_USERNAME` và `FIT_MOODLE_PASSWORD`.

---

## 3. Cấu hình MCP Client (Antigravity / Claude Desktop / Cursor)

Thêm mục `"fit-hcmus-moodle"` vào tệp `mcp_config.json` (ví dụ `~/.gemini/config/mcp_config.json` trên Antigravity):

```json
{
  "mcpServers": {
    "fit-hcmus-moodle": {
      "command": "node",
      "args": [
        "/path/to/fit-hcmus-mcp/dist/index.js"
      ],
      "env": {
        "FIT_MOODLE_URL": "https://courses.fit.hcmus.edu.vn",
        "FIT_MOODLE_TOKEN": "YOUR_32_CHAR_MOODLE_SECURITY_KEY"
      }
    }
  }
}
```

> **Mẹo**: Bạn có thể bỏ trống `FIT_MOODLE_TOKEN` trong `mcp_config.json` rồi gọi tool `fit_login` một lần trong lúc chat — token sẽ được lưu tự động vào `~/.fit-hcmus-mcp/credentials.json` cho mọi phiên làm việc sau.

---

## 4. Danh sách 21 Công cụ (MCP Tools)

| Nhóm | Tên Tool | Mô tả chức năng |
| :--- | :--- | :--- |
| **Xác thực & Hệ thống** | `fit_get_public_config` | Kiểm tra cấu hình công khai, trạng thái bảo trì và các cổng SSO của `courses.fit.hcmus.edu.vn` (không cần đăng nhập). |
| | `fit_auth_status` | Xem thông tin tài khoản hiện tại (Họ tên, MSSV/username, User ID, quyền API). |
| | `fit_login` | Đăng nhập bằng `token`, `cookie` (`MoodleSession`), hoặc `username` + `password`. |
| | `fit_logout` | Đăng xuất và xóa thông tin xác thực đã lưu. |
| **Môn học & Tài liệu** | `fit_list_courses` | Liệt kê các môn đã ghi danh (`inprogress`, `past`, `favourites`, `all`), lọc theo tên/mã môn. |
| | `fit_search_courses` | Tìm kiếm môn học trên toàn hệ thống theo tên môn, mã lớp hoặc giảng viên. |
| | `fit_get_course_contents` | Xem toàn bộ tuần học, đề cương, slide, link, bài tập, quiz của một môn (`course_id`). |
| | `fit_download_file` | Tải slide PDF, đề Lab/Đồ án, tệp đính kèm về máy tính (tự động gắn `wstoken` an toàn). |
| **Bài tập & Nộp bài** | `fit_list_assignments` | Liệt kê bài tập/đồ án trên một hoặc tất cả các môn, lọc `upcoming` / `overdue`, đếm ngược hạn nộp (`GMT+7`). |
| | `fit_get_assignment_status` | Kiểm tra đã nộp bài chưa (cá nhân & nhóm), danh sách tệp đã nộp, điểm số và nhận xét của giảng viên/TA. |
| | `fit_submit_assignment` | **Nộp bài tập trực tiếp** từ máy tính (một hoặc nhiều tệp `.zip`/`.pdf`/`.txt`... và/hoặc văn bản trực tuyến), tự động kiểm tra đối chiếu sau khi nộp. |
| | `fit_remove_submission` | Gỡ bài nộp hiện tại trên Moodle (khi bài tập còn trong hạn cho phép sửa). |
| | `fit_get_upcoming_deadlines` | Tổng hợp lịch sự kiện & deadline sắp tới từ Calendar / Timeline. |
| **Bảng điểm** | `fit_get_grades_overview` | Xem tổng hợp điểm tổng kết của tất cả các môn học. |
| | `fit_get_course_grades` | Xem điểm chi tiết từng cột (Lab, Quiz, Giữa kỳ, Đồ án, Cuối kỳ) trong một môn. |
| **Diễn đàn & Thông báo** | `fit_list_forums` | Liệt kê các kênh Thông báo và Diễn đàn hỏi đáp của các môn học. |
| | `fit_list_forum_discussions` | Xem danh sách chủ đề / thông báo mới nhất trong một diễn đàn. |
| | `fit_get_discussion_posts` | Đọc chi tiết toàn bộ bài viết và phản hồi trong một chủ đề thông báo/thảo luận. |
| **Quiz, Thông báo & Mở rộng** | `fit_list_quizzes` | Xem danh sách bài trắc nghiệm/thi trực tuyến, giờ mở/đóng đề và lịch sử làm bài. |
| | `fit_get_notifications` | Xem thông báo hệ thống mới nhất (điểm mới, bài tập mới, thông báo môn học). |
| | `fit_call_moodle_ws` | Gọi trực tiếp bất kỳ hàm Moodle REST Web Service (`wsfunction`) nâng cao nào. |

---

## License

[MIT](./LICENSE)
