import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  decodeHtmlEntities,
  formatBytes,
  formatTimestampVN,
  htmlToMarkdown,
} from '../html.js';
import { type FitMoodleClient, MoodleApiError } from '../moodle-client.js';
import type {
  MoodleAssignment,
  MoodleAssignmentCourse,
  MoodleRemoveSubmissionResult,
  MoodleSubmissionData,
  MoodleSubmissionStatus,
  MoodleWsWarning,
} from '../types.js';
import { runTool } from './helpers.js';

interface FlattenedAssignment {
  courseId: number;
  courseName: string;
  courseShortname: string;
  assignment: MoodleAssignment;
}

const SUBMISSION_STATUS_MAP: Record<string, string> = {
  submitted: '✅ Đã nộp (Submitted for grading)',
  draft: '📝 Bản nháp (Draft - chưa bấm chốt nộp chính thức)',
  new: '⏳ Chưa nộp bài (No attempt)',
};

function selectActiveSubmission(status: MoodleSubmissionStatus): {
  sub?: MoodleSubmissionData;
  isTeam: boolean;
} {
  const attempt = status.lastattempt;
  if (
    attempt?.teamsubmission &&
    (attempt.teamsubmission.status !== 'new' ||
      !attempt.submission ||
      attempt.submission.status === 'new')
  ) {
    return { sub: attempt.teamsubmission, isTeam: true };
  }
  return { sub: attempt?.submission, isTeam: false };
}

function formatSubmissionDetails(
  assignId: number,
  status: MoodleSubmissionStatus
): string[] {
  const attempt = status.lastattempt;
  const { sub, isTeam } = selectActiveSubmission(status);
  const canEdit = attempt?.canedit ?? attempt?.caneditowner ?? false;

  const lines: string[] = [
    `# Trạng thái bài tập (assign_id: \`${assignId}\`)${isTeam ? ' 👥 [Bài tập Nhóm]' : ''}`,
    `- **Trạng thái nộp**: ${sub?.status ? SUBMISSION_STATUS_MAP[sub.status] || sub.status : 'Chưa có dữ liệu'}`,
    `- **Trạng thái chấm điểm**: \`${attempt?.gradingstatus || 'notgraded'}\` (${attempt?.graded ? 'Đã chấm' : 'Chưa chấm'})`,
    `- **Cho phép sửa/cập nhật bài**: ${canEdit ? 'Có' : 'Không'}${attempt?.locked ? ' (Đã khóa)' : ''}`,
  ];

  if (attempt?.extensionduedate) {
    lines.push(
      `- **Gia hạn riêng đến**: ${formatTimestampVN(attempt.extensionduedate, true)}`
    );
  }

  if (sub?.timemodified && sub.status !== 'new') {
    lines.push(
      `- **Cập nhật bài nộp lúc**: ${formatTimestampVN(sub.timemodified)}`
    );
  }

  if (sub?.plugins) {
    for (const plugin of sub.plugins) {
      if (plugin.fileareas) {
        for (const area of plugin.fileareas) {
          if (area.files && area.files.length > 0) {
            lines.push(`## Tệp đã tải lên (${plugin.name}):`);
            for (const f of area.files) {
              lines.push(
                `- 📄 **${f.filename}** (${formatBytes(f.filesize)}, nộp lúc ${formatTimestampVN(f.timemodified)}) -> \`${f.fileurl}\``
              );
            }
          }
        }
      }
      if (plugin.editorfields) {
        for (const field of plugin.editorfields) {
          const textMd = htmlToMarkdown(field.text);
          if (textMd) {
            lines.push(
              `## Văn bản nộp trực tuyến (${field.name}):`,
              textMd
            );
          }
        }
      }
    }
  }

  if (status.feedback) {
    const fb = status.feedback;
    lines.push(`## Kết quả & Phản hồi từ Giảng viên / Trợ giảng:`);
    if (fb.gradefordisplay) {
      lines.push(`- **Điểm số**: **${htmlToMarkdown(fb.gradefordisplay)}**`);
    }
    if (fb.gradeddate) {
      lines.push(`- **Ngày chấm**: ${formatTimestampVN(fb.gradeddate)}`);
    }
    if (fb.plugins) {
      for (const p of fb.plugins) {
        for (const ef of p.editorfields || []) {
          const commentMd = htmlToMarkdown(ef.text);
          if (commentMd) {
            lines.push(`- **Nhận xét**:\n${commentMd}`);
          }
        }
        for (const area of p.fileareas || []) {
          for (const f of area.files || []) {
            lines.push(
              `- **Tệp phản hồi**: **${f.filename}** -> \`${f.fileurl}\``
            );
          }
        }
      }
    }
  }

  return lines;
}

export function registerAssignmentTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_list_assignments',
    'Lấy danh sách bài tập/đồ án (Assignments) của một hoặc tất cả các môn học trên FIT@HCMUS Moodle, kèm hạn nộp (GMT+7 + đếm ngược), đề bài chi tiết và tệp đính kèm.',
    {
      course_ids: z
        .array(z.number().int().positive())
        .optional()
        .describe(
          'Danh sách Course ID cần lấy bài tập (bỏ trống để lấy trên TẤT CẢ các môn đã ghi danh)'
        ),
      status_filter: z
        .enum(['upcoming', 'overdue', 'all'])
        .default('all')
        .describe(
          'Bộ lọc hạn nộp: upcoming (chưa hết hạn), overdue (đã quá hạn), all (tất cả)'
        ),
      include_intro: z
        .boolean()
        .default(true)
        .describe('Hiển thị nội dung yêu cầu đề bài (intro)'),
    },
    async ({ course_ids, status_filter, include_intro }) =>
      runTool(async () => {
        const res = await client.callWs<{
          courses: MoodleAssignmentCourse[];
        }>('mod_assign_get_assignments', {
          ...(course_ids && course_ids.length > 0
            ? { courseids: course_ids }
            : {}),
        });

        const nowSec = Math.floor(Date.now() / 1000);
        const items: FlattenedAssignment[] = [];

        for (const course of res.courses || []) {
          for (const assign of course.assignments || []) {
            if (status_filter === 'upcoming') {
              if (assign.duedate > 0 && assign.duedate < nowSec) continue;
            } else if (status_filter === 'overdue') {
              if (!assign.duedate || assign.duedate >= nowSec) continue;
            }
            items.push({
              courseId: course.id,
              courseName: course.fullname,
              courseShortname: course.shortname,
              assignment: assign,
            });
          }
        }

        items.sort((a, b) => {
          const da = a.assignment.duedate || Number.MAX_SAFE_INTEGER;
          const db = b.assignment.duedate || Number.MAX_SAFE_INTEGER;
          return da - db;
        });

        if (items.length === 0) {
          return `Không có bài tập nào khớp với bộ lọc \`${status_filter}\`.`;
        }

        const lines: string[] = [
          `# Danh sách Bài tập / Đồ án (${items.length} mục - lọc: \`${status_filter}\`)`,
          '',
        ];

        for (const { courseId, courseName, assignment: a } of items) {
          const teamTag = a.teamsubmission ? ' 👥 [Nhóm]' : '';
          lines.push(
            `## [assign_id: \`${a.id}\` | cmid: \`${a.cmid}\`] ${decodeHtmlEntities(a.name)}${teamTag}`
          );
          lines.push(
            `- **Môn học**: ${decodeHtmlEntities(courseName)} (Course ID: \`${courseId}\`)`
          );
          lines.push(
            `- **Link nộp bài**: ${client.getBaseUrl()}/mod/assign/view.php?id=${a.cmid}`
          );
          if (a.allowsubmissionsfromdate > 0) {
            lines.push(
              `- **Mở nộp từ**: ${formatTimestampVN(a.allowsubmissionsfromdate)}`
            );
          }
          lines.push(
            `- **Hạn chót (Due date)**: **${formatTimestampVN(a.duedate, true)}**`
          );
          if (a.cutoffdate > 0) {
            lines.push(
              `- **Khóa sổ (Cut-off date)**: ${formatTimestampVN(a.cutoffdate, true)}`
            );
          }

          const attachments = [
            ...(a.introattachments || []),
            ...(a.introfiles || []),
          ];
          if (attachments.length > 0) {
            lines.push(`- **Tệp đính kèm đề bài**:`);
            for (const f of attachments) {
              lines.push(
                `  - 📄 **${f.filename}** (${formatBytes(f.filesize)}) -> \`${f.fileurl}\``
              );
            }
          }

          if (include_intro && a.intro) {
            const introMd = htmlToMarkdown(a.intro);
            if (introMd) {
              lines.push(`- **Nội dung yêu cầu**:\n\n${introMd}`);
            }
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );

  server.tool(
    'fit_get_assignment_status',
    'Kiểm tra trạng thái nộp bài (cá nhân lẫn theo nhóm) và chấm điểm chi tiết của một bài tập cụ thể (`assign_id`, lấy từ `fit_list_assignments` hoặc `instance` trong `fit_get_course_contents`).',
    {
      assign_id: z
        .number()
        .int()
        .positive()
        .describe('Assignment instance ID (`assign_id`, KHÔNG phải cmid)'),
    },
    async ({ assign_id }) =>
      runTool(async () => {
        const status = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );
        return formatSubmissionDetails(assign_id, status).join('\n');
      })
  );

  server.tool(
    'fit_submit_assignment',
    'Nộp bài tập lên FIT@HCMUS Moodle: hỗ trợ tải lên một hoặc nhiều tệp từ máy tính (`.zip`, `.pdf`, `.txt`, code...) qua `/webservice/upload.php` và/hoặc nộp văn bản trực tuyến (`online_text`), sau đó tự động kiểm tra đối chiếu lại trạng thái bài nộp trên Moodle.',
    {
      assign_id: z
        .number()
        .int()
        .positive()
        .describe(
          'Assignment instance ID (`assign_id` lấy từ `fit_list_assignments`, KHÔNG phải cmid)'
        ),
      file_paths: z
        .array(z.string().min(1))
        .optional()
        .describe(
          'Danh sách đường dẫn tuyệt đối của các tệp trên máy tính cần nộp (lưu ý: danh sách tệp này sẽ thay thế bộ tệp đã nộp trước đó của bài tập)'
        ),
      online_text: z
        .string()
        .optional()
        .describe(
          'Nội dung văn bản nộp trực tuyến (dành cho các bài tập bật chế độ Online Text)'
        ),
      finalize_submission: z
        .boolean()
        .default(false)
        .describe(
          'Đặt `true` nếu bài tập dùng chế độ bản nháp (`submissiondrafts=1`) và bạn muốn bấm chốt nộp chấm điểm vĩnh viễn (khóa sửa bài). Với đa số bài tập trên Moodle FIT (`submissiondrafts=0`), để `false` bài vẫn tự động ở trạng thái `submitted` (Đã nộp) mà vẫn cập nhật lại được trước hạn.'
        ),
    },
    async ({ assign_id, file_paths, online_text, finalize_submission }) =>
      runTool(async () => {
        const hasFiles = Array.isArray(file_paths) && file_paths.length > 0;
        const hasText =
          online_text !== undefined && online_text.trim().length > 0;

        if (!hasFiles && !hasText) {
          throw new MoodleApiError(
            'Vui lòng truyền ít nhất `file_paths` (đường dẫn tệp cần nộp) hoặc `online_text` (văn bản nộp trực tuyến).',
            'emptyinput'
          );
        }

        // 1. Pre-check if submission is open & editable before uploading large files
        const preStatus = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );
        const preAttempt = preStatus.lastattempt;
        const canEdit =
          preAttempt?.canedit ?? preAttempt?.caneditowner ?? true;
        if (preAttempt?.locked || canEdit === false) {
          throw new MoodleApiError(
            `Bài tập \`${assign_id}\` hiện đã khóa hoặc hết hạn cho phép nộp/chỉnh sửa (\`canedit=false\`).`,
            'submissionlocked'
          );
        }

        // 2. Upload files to Moodle draft area if requested
        const plugindata: Record<string, unknown> = {};
        let uploadedSummary: string[] = [];

        if (hasFiles && file_paths) {
          const uploadRes = await client.uploadFilesToDraftArea(file_paths);
          plugindata.files_filemanager = uploadRes.itemid;
          uploadedSummary = uploadRes.uploaded.map(
            (u) => `- \`${u.filename}\` (${formatBytes(u.sizeBytes)})`
          );
        }

        if (hasText && online_text !== undefined) {
          const textItemId = await client.getUnusedDraftItemId();
          plugindata.onlinetext_editor = {
            text: online_text,
            format: 1,
            itemid: textItemId,
          };
        }

        // 3. Save submission on Moodle
        const saveWarnings = await client.callWs<MoodleWsWarning[]>(
          'mod_assign_save_submission',
          {
            assignmentid: assign_id,
            plugindata,
          }
        );

        if (Array.isArray(saveWarnings) && saveWarnings.length > 0) {
          const warnMsg = saveWarnings
            .map((w) => `[${w.warningcode}] ${w.message}`)
            .join('; ');
          throw new MoodleApiError(
            `Moodle từ chối lưu bài nộp: ${warnMsg}`,
            saveWarnings[0].warningcode
          );
        }

        // 4. Verify updated submission status & optionally finalize if draft mode
        let postStatus = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );
        const { sub: savedSub } = selectActiveSubmission(postStatus);

        if (finalize_submission && savedSub?.status === 'draft') {
          const submitWarnings = await client.callWs<MoodleWsWarning[]>(
            'mod_assign_submit_for_grading',
            {
              assignmentid: assign_id,
              acceptsubmissionstatement: true,
            }
          );
          if (Array.isArray(submitWarnings) && submitWarnings.length > 0) {
            const warnMsg = submitWarnings
              .map((w) => `[${w.warningcode}] ${w.message}`)
              .join('; ');
            throw new MoodleApiError(
              `Đã lưu bản nháp nhưng không thể chốt nộp (submit_for_grading): ${warnMsg}`,
              submitWarnings[0].warningcode
            );
          }

          postStatus = await client.callWs<MoodleSubmissionStatus>(
            'mod_assign_get_submission_status',
            { assignid: assign_id }
          );
        }

        const { sub: finalSub } = selectActiveSubmission(postStatus);
        const draftNotice =
          finalSub?.status === 'draft' && !finalize_submission
            ? '\n> ⚠️ **Lưu ý**: Bài tập này dùng chế độ Bản nháp (`draft`). Khi đã chắc chắn 100%, hãy gọi lại `fit_submit_assignment` với `finalize_submission=true` để chốt nộp chấm điểm (lưu ý sau khi chốt sẽ khóa sửa bài).'
            : '';

        return [
          `# 🎉 Nộp bài lên FIT@HCMUS Moodle thành công!`,
          ...(uploadedSummary.length > 0
            ? [`**Tệp vừa tải lên:**`, ...uploadedSummary, '']
            : []),
          ...formatSubmissionDetails(assign_id, postStatus),
          draftNotice,
        ]
          .filter((l) => l !== undefined)
          .join('\n');
      })
  );

  server.tool(
    'fit_remove_submission',
    'Gỡ/xóa bài nộp hiện tại của một bài tập trên FIT@HCMUS Moodle (chỉ thực hiện được khi bài tập còn trong thời hạn cho phép chỉnh sửa `canedit=true`).',
    {
      assign_id: z
        .number()
        .int()
        .positive()
        .describe('Assignment instance ID (`assign_id`, KHÔNG phải cmid)'),
      confirm: z
        .boolean()
        .describe('Đặt `true` để xác nhận chắc chắn muốn xóa bài nộp hiện tại'),
    },
    async ({ assign_id, confirm }) =>
      runTool(async () => {
        if (!confirm) {
          throw new MoodleApiError(
            'Hủy thao tác: cần đặt `confirm=true` để xác nhận xóa bài nộp.',
            'notconfirmed'
          );
        }

        const preStatus = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );
        const preAttempt = preStatus.lastattempt;
        const canEdit =
          preAttempt?.canedit ?? preAttempt?.caneditowner ?? true;
        if (preAttempt?.locked || canEdit === false) {
          throw new MoodleApiError(
            `Bài tập \`${assign_id}\` hiện đã khóa hoặc hết hạn cho phép chỉnh sửa/gỡ bài (\`canedit=false\`).`,
            'submissionlocked'
          );
        }

        const siteInfo = await client.getSiteInfo();
        const removeRes = await client.callWs<
          MoodleRemoveSubmissionResult | MoodleWsWarning[]
        >('mod_assign_remove_submission', {
          assignid: assign_id,
          userid: siteInfo.userid,
        });

        const warnings = Array.isArray(removeRes)
          ? removeRes
          : removeRes?.warnings ?? [];
        const failed = Array.isArray(removeRes)
          ? warnings.length > 0
          : removeRes?.status === false ||
            (removeRes?.status === undefined && warnings.length > 0);

        if (failed) {
          const warnMsg =
            warnings.length > 0
              ? warnings.map((w) => `[${w.warningcode}] ${w.message}`).join('; ')
              : 'Moodle từ chối gỡ bài nộp (status=false).';
          throw new MoodleApiError(
            `Không thể xóa bài nộp: ${warnMsg}`,
            warnings[0]?.warningcode || 'removesubmissionfailed'
          );
        }

        const postStatus = await client.callWs<MoodleSubmissionStatus>(
          'mod_assign_get_submission_status',
          { assignid: assign_id }
        );

        const warningLines =
          warnings.length > 0
            ? [
                '',
                `> ⚠️ **Lưu ý từ Moodle**: ${warnings
                  .map((w) => `[${w.warningcode}] ${w.message}`)
                  .join('; ')}`,
              ]
            : [];

        return [
          `# Đã xóa bài nộp của bài tập \`${assign_id}\``,
          '',
          ...formatSubmissionDetails(assign_id, postStatus),
          ...warningLines,
        ].join('\n');
      })
  );
}
