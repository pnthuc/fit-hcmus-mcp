import { MoodleApiError } from '../moodle-client.js';

export interface ToolTextResult {
  [key: string]: unknown;
  isError?: boolean;
  content: Array<{
    type: 'text';
    text: string;
  }>;
}

export function okText(text: string): ToolTextResult {
  return {
    content: [{ type: 'text', text }],
  };
}

export function errText(error: unknown): ToolTextResult {
  if (error instanceof MoodleApiError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `Lỗi Moodle API${error.errorcode ? ` [${error.errorcode}]` : ''}: ${error.message}`,
        },
      ],
    };
  }
  const msg = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text', text: `Lỗi thực thi: ${msg}` }],
  };
}

export async function runTool(
  fn: () => Promise<string>
): Promise<ToolTextResult> {
  try {
    const output = await fn();
    return okText(output);
  } catch (err) {
    return errText(err);
  }
}
