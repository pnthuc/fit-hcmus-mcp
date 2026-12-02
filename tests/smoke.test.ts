import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { htmlToMarkdown } from '../src/html.js';
import {
  FitMoodleClient,
  MoodleApiError,
  flattenMoodleParams,
} from '../src/moodle-client.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ENTRY = path.resolve(__dirname, '..', 'dist', 'index.js');

const MOCK_TOKEN = '0123456789abcdef0123456789abcdef';

describe('Unit helpers & Moodle protocol serialization', () => {
  it('serializes Moodle PHP bracket parameters and booleans properly', () => {
    const params = flattenMoodleParams({
      userid: 42,
      returnusercount: false,
      includenew: true,
      courseids: [101, 202],
      options: [{ name: 'sectionnumber', value: '1' }],
    });

    assert.equal(params.get('userid'), '42');
    assert.equal(params.get('returnusercount'), '0');
    assert.equal(params.get('includenew'), '1');
    assert.equal(params.get('courseids[0]'), '101');
    assert.equal(params.get('courseids[1]'), '202');
    assert.equal(params.get('options[0][name]'), 'sectionnumber');
    assert.equal(params.get('options[0][value]'), '1');
  });

  it('converts Moodle HTML fragments to clean Markdown', () => {
    const html =
      '<h3>Thông báo Đồ án 1</h3><p>Hạn nộp: <strong>23:55</strong> &ndash; nộp file <code>MSSV.zip</code> tại <a href="https://courses.fit.hcmus.edu.vn/mod/assign/view.php?id=99">Link nộp bài</a>.</p><ul><li>Không nộp trễ</li><li>Đặt đúng tên file</li></ul>';
    const md = htmlToMarkdown(html);
    assert.match(md, /### Thông báo Đồ án 1/);
    assert.match(md, /\*\*23:55\*\* – nộp file `MSSV\.zip`/);
    assert.match(
      md,
      /\[Link nộp bài\]\(https:\/\/courses\.fit\.hcmus\.edu\.vn\/mod\/assign\/view\.php\?id=99\)/
    );
    assert.match(md, /- Không nộp trễ/);
  });

  it('rewrites pluginfile URLs and blocks external origin token leakage', () => {
    const client = new FitMoodleClient({
      baseUrl: 'https://courses.fit.hcmus.edu.vn',
      downloadDir: os.tmpdir(),
      credentialsFile: path.join(os.tmpdir(), 'unused.json'),
    });

    const authed = client.buildAuthenticatedFileUrl(
      'https://courses.fit.hcmus.edu.vn/pluginfile.php/123/mod_resource/content/1/Slide01.pdf?forcedownload=1',
      MOCK_TOKEN
    );
    assert.equal(
      authed.pathname,
      '/webservice/pluginfile.php/123/mod_resource/content/1/Slide01.pdf'
    );
    assert.equal(authed.searchParams.get('token'), MOCK_TOKEN);
    assert.equal(authed.searchParams.get('forcedownload'), '1');

    assert.throws(
      () =>
        client.buildAuthenticatedFileUrl(
          'https://evil.example.com/pluginfile.php/1/file.pdf',
          MOCK_TOKEN
        ),
      (err: unknown) =>
        err instanceof MoodleApiError && err.errorcode === 'externalurl'
    );
  });
});

describe('End-to-End MCP Stdio Server & Mock Moodle LMS', () => {
  let mockHttp: http.Server;
  let mockBaseUrl = '';
  let mcpClient: Client;
  let transport: StdioClientTransport;
  let tempDir: string;
  let submittedFilename: string | null = null;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fit-mcp-test-'));

    mockHttp = http.createServer(async (req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const bodyStr = Buffer.concat(chunks).toString('utf8');

      if (reqUrl.pathname === '/lib/ajax/service-nologin.php') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              error: false,
              data: {
                wwwroot: mockBaseUrl,
                httpswwwroot: mockBaseUrl,
                sitename: 'Website môn học - fit@hcmus',
                guestlogin: 0,
                rememberusername: 2,
                authloginviaemail: 1,
                enablewebservices: 1,
                enablemobilewebservice: 1,
                maintenanceenabled: 0,
                maintenancemessage: '',
                typeoflogin: 1,
                showloginform: 1,
                lang: 'vi',
                identityproviders: [
                  { name: 'Microsoft', iconurl: '', url: `${mockBaseUrl}/auth/oauth2/login.php?id=3` },
                  { name: 'Google', iconurl: '', url: `${mockBaseUrl}/auth/oauth2/login.php?id=2` },
                ],
              },
            },
          ])
        );
        return;
      }

      if (reqUrl.pathname === '/user/managetoken.php') {
        const cookie = req.headers.cookie || '';
        if (!cookie.includes('MoodleSession=valid_sso_cookie')) {
          res.writeHead(302, { Location: `${mockBaseUrl}/login/index.php` });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<html><body><table><tr><td>${MOCK_TOKEN}</td><td>Moodle mobile web service</td></tr></table></body></html>`
        );
        return;
      }

      if (reqUrl.pathname === '/webservice/rest/server.php') {
        const form = new URLSearchParams(bodyStr);
        const wstoken = form.get('wstoken');
        const wsfunction = form.get('wsfunction');

        if (wstoken !== MOCK_TOKEN) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              exception: 'moodle_exception',
              errorcode: 'invalidtoken',
              message: 'Invalid token',
            })
          );
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        switch (wsfunction) {
          case 'core_webservice_get_site_info':
            res.end(
              JSON.stringify({
                sitename: 'Website môn học - fit@hcmus',
                username: '22120001',
                firstname: 'An',
                lastname: 'Nguyễn Văn',
                fullname: 'Nguyễn Văn An',
                lang: 'vi',
                userid: 9001,
                siteurl: mockBaseUrl,
                userpictureurl: '',
                downloadfiles: 1,
                functions: [{ name: 'core_webservice_get_site_info', version: '4.1' }],
              })
            );
            return;

          case 'core_enrol_get_users_courses':
            res.end(
              JSON.stringify([
                {
                  id: 501,
                  shortname: 'CSC10002_24CTT1',
                  fullname: 'Kỹ thuật lập trình - 24CTT1',
                  coursecategory: 'Học kỳ 1',
                  progress: 75,
                  lastaccess: 1760000000,
                  isfavourite: true,
                },
              ])
            );
            return;

          case 'core_course_get_contents':
            res.end(
              JSON.stringify([
                {
                  id: 1,
                  name: 'Tuần 1: Con trỏ và Cấp phát động',
                  section: 1,
                  summary: '<p>Tài liệu bài giảng tuần 1</p>',
                  modules: [
                    {
                      id: 7001,
                      instance: 301,
                      name: 'Slide Bài giảng 01',
                      modname: 'resource',
                      contents: [
                        {
                          type: 'file',
                          filename: 'Lecture01_Pointers.pdf',
                          filesize: 2048,
                          fileurl: `${mockBaseUrl}/pluginfile.php/10/mod_resource/content/1/Lecture01_Pointers.pdf`,
                        },
                      ],
                    },
                  ],
                },
              ])
            );
            return;

          case 'mod_assign_get_assignments':
            res.end(
              JSON.stringify({
                courses: [
                  {
                    id: 501,
                    fullname: 'Kỹ thuật lập trình - 24CTT1',
                    shortname: 'CSC10002_24CTT1',
                    assignments: [
                      {
                        id: 8801,
                        cmid: 7002,
                        course: 501,
                        name: 'Lab 01 - Pointers & Linked List',
                        duedate: Math.floor(Date.now() / 1000) + 86400 * 3,
                        allowsubmissionsfromdate: Math.floor(Date.now() / 1000) - 86400,
                        cutoffdate: 0,
                        grade: 10,
                        timemodified: Math.floor(Date.now() / 1000),
                        intro: '<p>Nộp file <strong>MSSV_Lab01.zip</strong>.</p>',
                      },
                    ],
                  },
                ],
              })
            );
            return;

          case 'core_files_get_unused_draft_itemid':
            res.end(JSON.stringify({ itemid: 777001 }));
            return;

          case 'mod_assign_get_submission_status':
            res.end(
              JSON.stringify({
                lastattempt: {
                  canedit: true,
                  locked: false,
                  graded: false,
                  gradingstatus: 'notgraded',
                  submission: submittedFilename
                    ? {
                        id: 901,
                        userid: 9001,
                        attemptnumber: 0,
                        timecreated: 1760000100,
                        timemodified: 1760000100,
                        status: 'submitted',
                        plugins: [
                          {
                            type: 'file',
                            name: 'Nộp tập tin',
                            fileareas: [
                              {
                                area: 'submission_files',
                                files: [
                                  {
                                    filename: submittedFilename,
                                    filesize: 128,
                                    timemodified: 1760000100,
                                    fileurl: `${mockBaseUrl}/webservice/pluginfile.php/10/assignsubmission_file/submission_files/901/${submittedFilename}`,
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      }
                    : {
                        id: 901,
                        userid: 9001,
                        attemptnumber: 0,
                        timecreated: 1760000000,
                        timemodified: 1760000000,
                        status: 'new',
                        plugins: [],
                      },
                },
              })
            );
            return;

          case 'mod_assign_save_submission':
            assert.equal(form.get('assignmentid'), '8801');
            assert.equal(form.get('plugindata[files_filemanager]'), '777001');
            submittedFilename = '22120001_Lab01.zip';
            res.end(JSON.stringify([]));
            return;

          case 'mod_assign_remove_submission':
            if (
              form.get('assignmentid') !== null ||
              !form.get('assignid') ||
              !form.get('userid')
            ) {
              res.end(
                JSON.stringify({
                  exception: 'invalid_parameter_exception',
                  errorcode: 'invalidparameter',
                  message: 'Phát hiện giá trị tham số không phù hợp',
                })
              );
              return;
            }
            if (form.get('assignid') === '9999') {
              res.end(
                JSON.stringify({
                  status: false,
                  warnings: [
                    {
                      warningcode: 'cannotremovesubmission',
                      message: 'Hết thời gian gỡ bài nộp',
                    },
                  ],
                })
              );
              return;
            }
            assert.equal(form.get('assignid'), '8801');
            assert.equal(form.get('userid'), '9001');
            submittedFilename = null;
            res.end(JSON.stringify({ status: true, warnings: [] }));
            return;

          default:
            res.end(JSON.stringify({ ok: true, wsfunction }));
            return;
        }
      }

      if (reqUrl.pathname === '/webservice/upload.php') {
        if (!bodyStr.includes(MOCK_TOKEN) || !bodyStr.includes('22120001_Lab01.zip')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid upload', errorcode: 'uploaderror' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              component: 'user',
              contextid: 55,
              userid: 9001,
              filearea: 'draft',
              filename: '22120001_Lab01.zip',
              filepath: '/',
              itemid: 777001,
            },
          ])
        );
        return;
      }

      if (
        reqUrl.pathname ===
        '/webservice/pluginfile.php/10/mod_resource/content/1/Lecture01_Pointers.pdf'
      ) {
        if (reqUrl.searchParams.get('token') !== MOCK_TOKEN) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/pdf' });
        res.end(Buffer.from('%PDF-1.4 mock slide content'));
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      mockHttp.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = mockHttp.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind');
    mockBaseUrl = `http://127.0.0.1:${addr.port}`;

    transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER_ENTRY],
      env: {
        ...process.env,
        FIT_MOODLE_URL: mockBaseUrl,
        FIT_MOODLE_DOWNLOAD_DIR: tempDir,
      },
    });

    mcpClient = new Client({
      name: 'fit-hcmus-smoke-tester',
      version: '1.0.0',
    });

    await mcpClient.connect(transport);
  });

  after(async () => {
    await mcpClient?.close();
    await new Promise<void>((resolve) => mockHttp?.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('registers all 21 FIT@HCMUS Moodle tools over MCP stdio', async () => {
    const { tools } = await mcpClient.listTools();
    assert.equal(tools.length, 21);
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('fit_get_public_config'));
    assert.ok(names.includes('fit_login'));
    assert.ok(names.includes('fit_list_courses'));
    assert.ok(names.includes('fit_get_course_contents'));
    assert.ok(names.includes('fit_download_file'));
    assert.ok(names.includes('fit_list_assignments'));
    assert.ok(names.includes('fit_get_assignment_status'));
    assert.ok(names.includes('fit_submit_assignment'));
    assert.ok(names.includes('fit_remove_submission'));
    assert.ok(names.includes('fit_get_upcoming_deadlines'));
    assert.ok(names.includes('fit_get_course_grades'));
    assert.ok(names.includes('fit_list_forum_discussions'));
  });

  it('fetches unauthenticated public config', async () => {
    const res = await mcpClient.callTool({
      name: 'fit_get_public_config',
      arguments: {},
    });
    const text = (res.content as Array<{ text: string }>)[0].text;
    assert.match(text, /Website môn học - fit@hcmus/);
    assert.match(text, /Microsoft/);
    assert.match(text, /Google/);
  });

  it('exchanges SSO MoodleSession cookie for wstoken and queries courses, assignments, and downloads files', async () => {
    const loginRes = await mcpClient.callTool({
      name: 'fit_login',
      arguments: {
        cookie: 'valid_sso_cookie',
        persist: false,
      },
    });
    assert.ok(!loginRes.isError);
    assert.match(
      (loginRes.content as Array<{ text: string }>)[0].text,
      /Nguyễn Văn An/
    );

    const coursesRes = await mcpClient.callTool({
      name: 'fit_list_courses',
      arguments: { classification: 'all' },
    });
    assert.match(
      (coursesRes.content as Array<{ text: string }>)[0].text,
      /Kỹ thuật lập trình - 24CTT1/
    );

    const contentsRes = await mcpClient.callTool({
      name: 'fit_get_course_contents',
      arguments: { course_id: 501 },
    });
    assert.match(
      (contentsRes.content as Array<{ text: string }>)[0].text,
      /Lecture01_Pointers\.pdf/
    );

    const assignRes = await mcpClient.callTool({
      name: 'fit_list_assignments',
      arguments: { status_filter: 'upcoming' },
    });
    assert.match(
      (assignRes.content as Array<{ text: string }>)[0].text,
      /Lab 01 - Pointers & Linked List/
    );

    const dlRes = await mcpClient.callTool({
      name: 'fit_download_file',
      arguments: {
        file_url: `${mockBaseUrl}/pluginfile.php/10/mod_resource/content/1/Lecture01_Pointers.pdf`,
      },
    });
    assert.ok(!dlRes.isError);
    const savedFile = path.join(tempDir, 'Lecture01_Pointers.pdf');
    assert.ok(fs.existsSync(savedFile));
    assert.equal(
      fs.readFileSync(savedFile, 'utf8'),
      '%PDF-1.4 mock slide content'
    );

    // End-to-end assignment file upload & submission verification
    const localZip = path.join(tempDir, '22120001_Lab01.zip');
    fs.writeFileSync(localZip, 'PK\x03\x04mockzippayload');

    const submitRes = await mcpClient.callTool({
      name: 'fit_submit_assignment',
      arguments: {
        assign_id: 8801,
        file_paths: [localZip],
      },
    });
    assert.ok(!submitRes.isError);
    const submitText = (submitRes.content as Array<{ text: string }>)[0].text;
    assert.match(submitText, /Nộp bài lên FIT@HCMUS Moodle thành công/);
    assert.match(submitText, /Đã nộp \(Submitted for grading\)/);
    assert.match(submitText, /22120001_Lab01\.zip/);

    // Remove submission verification
    const removeRes = await mcpClient.callTool({
      name: 'fit_remove_submission',
      arguments: {
        assign_id: 8801,
        confirm: true,
      },
    });
    assert.ok(!removeRes.isError);
    assert.match(
      (removeRes.content as Array<{ text: string }>)[0].text,
      /Chưa nộp bài/
    );

    // Remove submission failure / Moodle warning handling verification
    const failedRemoveRes = await mcpClient.callTool({
      name: 'fit_remove_submission',
      arguments: {
        assign_id: 9999,
        confirm: true,
      },
    });
    assert.equal(failedRemoveRes.isError, true);
    assert.match(
      (failedRemoveRes.content as Array<{ text: string }>)[0].text,
      /cannotremovesubmission/
    );
  });
});
