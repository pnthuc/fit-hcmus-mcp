import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  decodeHtmlEntities,
  formatTimestampVN,
  htmlToMarkdown,
} from '../html.js';
import type { FitMoodleClient } from '../moodle-client.js';
import type { MoodleCalendarEvent } from '../types.js';
import { runTool } from './helpers.js';

export function registerCalendarTools(
  server: McpServer,
  client: FitMoodleClient
): void {
  server.tool(
    'fit_get_upcoming_deadlines',
    'Xem lịch các sự kiện và deadline sắp tới trên toàn bộ các môn học của FIT@HCMUS Moodle (Timeline & Calendar Upcoming View). Cực kỳ hữu ích khi kiểm tra bài tập/quiz sắp hết hạn trong tuần.',
    {
      course_id: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Chỉ lọc lịch của 1 môn học cụ thể (bỏ trống để lấy tất cả các môn)'),
      days_ahead: z
        .number()
        .int()
        .min(1)
        .max(180)
        .default(30)
        .describe('Số ngày sắp tới cần kiểm tra trên Timeline (mặc định 30 ngày)'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(25)
        .describe('Số lượng sự kiện tối đa'),
    },
    async ({ course_id, days_ahead, limit }) =>
      runTool(async () => {
        const nowSec = Math.floor(Date.now() / 1000);
        const untilSec = nowSec + days_ahead * 86400;
        const eventsMap = new Map<number, MoodleCalendarEvent>();

        // 1. Action events (Timeline deadlines)
        try {
          if (course_id) {
            const res = await client.callWs<{ events: MoodleCalendarEvent[] }>(
              'core_calendar_get_action_events_by_course',
              {
                courseid: course_id,
                timesortfrom: nowSec - 86400, // include recently due within 24h
                timesortto: untilSec,
                limitnum: limit,
              }
            );
            for (const ev of res.events || []) eventsMap.set(ev.id, ev);
          } else {
            const res = await client.callWs<{ events: MoodleCalendarEvent[] }>(
              'core_calendar_get_action_events_by_timesort',
              {
                timesortfrom: nowSec - 86400,
                timesortto: untilSec,
                limitnum: limit,
              }
            );
            for (const ev of res.events || []) eventsMap.set(ev.id, ev);
          }
        } catch {
          // Fallback to upcoming view below
        }

        // 2. Upcoming calendar view (includes general calendar events)
        try {
          const upcoming = await client.callWs<{
            events: MoodleCalendarEvent[];
          }>('core_calendar_get_calendar_upcoming_view', {
            ...(course_id ? { courseid: course_id } : {}),
          });
          for (const ev of upcoming.events || []) {
            if (!eventsMap.has(ev.id)) {
              eventsMap.set(ev.id, ev);
            }
          }
        } catch {
          // Ignore if already got action events
        }

        const events = Array.from(eventsMap.values())
          .sort(
            (a, b) =>
              (a.timesort || a.timestart) - (b.timesort || b.timestart)
          )
          .slice(0, limit);

        if (events.length === 0) {
          return `Không có sự kiện hoặc deadline nào sắp tới trong ${days_ahead} ngày tới${course_id ? ` cho môn ID \`${course_id}\`` : ''}.`;
        }

        const lines: string[] = [
          `# Lịch sự kiện & Deadline sắp tới (${events.length} mục)`,
          '',
        ];

        for (const ev of events) {
          const ts = ev.timesort || ev.timestart;
          const overdueTag = ev.overdue ? ' ⚠️ **[QUÁ HẠN]**' : '';
          const modBadge = ev.modulename
            ? `[${ev.modulename.toUpperCase()}] `
            : '';

          lines.push(
            `## ${modBadge}${decodeHtmlEntities(ev.name)}${overdueTag}`
          );
          lines.push(`- **Thời hạn**: **${formatTimestampVN(ts, true)}**`);
          if (ev.course) {
            lines.push(
              `- **Môn học**: ${ev.course.fullname} (Course ID: \`${ev.course.id}\`)`
            );
          }
          if (ev.instance) {
            lines.push(`- **Instance ID**: \`${ev.instance}\``);
          }
          if (ev.action?.url || ev.url) {
            lines.push(`- **Link**: ${ev.action?.url || ev.url}`);
          }
          const desc = htmlToMarkdown(ev.description);
          if (desc) {
            lines.push(`- **Mô tả**: ${desc.slice(0, 400)}`);
          }
          lines.push('');
        }

        return lines.join('\n');
      })
  );
}
