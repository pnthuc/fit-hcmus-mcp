export interface MoodleIdentityProvider {
  name: string;
  iconurl: string;
  url: string;
}

export interface MoodlePublicConfig {
  wwwroot: string;
  httpswwwroot: string;
  sitename: string;
  guestlogin: number;
  rememberusername: number;
  authloginviaemail: number;
  enablewebservices: number;
  enablemobilewebservice: number;
  maintenanceenabled: number;
  maintenancemessage: string;
  logourl?: string;
  typeoflogin: number;
  launchurl?: string;
  identityproviders?: MoodleIdentityProvider[];
  lang?: string;
  showloginform?: number;
}

export interface MoodleSiteFunction {
  name: string;
  version: string;
}

export interface MoodleSiteInfo {
  sitename: string;
  username: string;
  firstname: string;
  lastname: string;
  fullname: string;
  lang: string;
  userid: number;
  siteurl: string;
  userpictureurl: string;
  functions: MoodleSiteFunction[];
  downloadfiles?: number;
  uploadfiles?: number;
  release?: string;
  version?: string;
  userissiteadmin?: boolean;
}

export interface MoodleCourse {
  id: number;
  shortname: string;
  fullname: string;
  displayname?: string;
  enrolledusercount?: number;
  idnumber?: string;
  visible?: number;
  summary?: string;
  summaryformat?: number;
  format?: string;
  showgrades?: boolean;
  lang?: string;
  enablecompletion?: boolean;
  category?: number;
  coursecategory?: string;
  progress?: number | null;
  completed?: boolean;
  startdate?: number;
  enddate?: number;
  lastaccess?: number;
  isfavourite?: boolean;
  hidden?: boolean;
}

export interface MoodleModuleContent {
  type: string; // 'file' | 'url' | 'content'
  filename: string;
  filepath?: string;
  filesize?: number;
  fileurl?: string;
  timecreated?: number;
  timemodified?: number;
  mimetype?: string;
  isexternalfile?: boolean;
  author?: string;
}

export interface MoodleModuleDate {
  label: string;
  timestamp: number;
}

export interface MoodleCourseModule {
  id: number; // cmid
  url?: string;
  name: string;
  instance?: number;
  contextid?: number;
  description?: string;
  visible?: number;
  uservisible?: boolean;
  modicon?: string;
  modname: string; // 'resource' | 'assign' | 'forum' | 'quiz' | 'folder' | 'url' | 'page' | 'label' ...
  modplural?: string;
  indent?: number;
   dates?: MoodleModuleDate[];
  contents?: MoodleModuleContent[];
}

export interface MoodleCourseSection {
  id: number;
  name: string;
  visible?: number;
  summary?: string;
  section?: number;
  uservisible?: boolean;
  modules: MoodleCourseModule[];
}

export interface MoodleFileAttachment {
  filename: string;
  filepath?: string;
  filesize?: number;
  fileurl: string;
  timemodified?: number;
  mimetype?: string;
}

export interface MoodleAssignmentConfig {
  plugin: string;
  subtype: string;
  name: string;
  value: string;
}

export interface MoodleAssignment {
  id: number;
  cmid: number;
  course: number;
  name: string;
  nosubmissions?: number;
  submissiondrafts?: number;
  requiresubmissionstatement?: number;
  teamsubmission?: number;
  duedate: number;
  allowsubmissionsfromdate: number;
  grade: number;
  timemodified: number;
  cutoffdate: number;
  gradingduedate?: number;
  intro?: string;
  introfiles?: MoodleFileAttachment[];
  introattachments?: MoodleFileAttachment[];
  configs?: MoodleAssignmentConfig[];
}

export interface MoodleDraftUploadedFile {
  component: string;
  contextid: number;
  userid: string | number;
  filearea: string;
  filename: string;
  filepath: string;
  itemid: number;
}

export interface MoodleWsWarning {
  item?: string;
  itemid?: number;
  warningcode: string;
  message: string;
}

export interface MoodleRemoveSubmissionResult {
  status?: boolean;
  warnings?: MoodleWsWarning[];
}

export interface MoodleAssignmentCourse {
  id: number;
  fullname: string;
  shortname: string;
  timemodified?: number;
  assignments: MoodleAssignment[];
}

export interface MoodleSubmissionPlugin {
  type: string;
  name: string;
  fileareas?: Array<{
    area: string;
    files?: MoodleFileAttachment[];
  }>;
  editorfields?: Array<{
    name: string;
    description?: string;
    text?: string;
    format?: number;
  }>;
}

export interface MoodleSubmissionData {
  id: number;
  userid: number;
  groupid?: number;
  attemptnumber: number;
  timecreated: number;
  timemodified: number;
  status: string; // 'new' | 'draft' | 'submitted'
  plugins?: MoodleSubmissionPlugin[];
}

export interface MoodleSubmissionStatus {
  lastattempt?: {
    submission?: MoodleSubmissionData;
    teamsubmission?: MoodleSubmissionData;
    submissiongroup?: number;
    submissionsenabled?: boolean;
    locked?: boolean;
    graded?: boolean;
    canedit?: boolean;
    caneditowner?: boolean;
    cansubmit?: boolean;
    extensionduedate?: number | null;
    gradingstatus?: string;
  };
  feedback?: {
    grade?: {
      grade?: string;
      timemodified?: number;
    };
    gradefordisplay?: string;
    gradeddate?: number;
    plugins?: MoodleSubmissionPlugin[];
  };
}

export interface MoodleCalendarEvent {
  id: number;
  name: string;
  description?: string;
  modulename?: string;
  instance?: number;
  eventtype?: string;
  timestart: number;
  timeduration?: number;
  timesort?: number;
  overdue?: boolean;
  url?: string;
  course?: {
    id: number;
    fullname: string;
    shortname: string;
  };
  action?: {
    name: string;
    url: string;
    itemcount?: number;
    actionable?: boolean;
  };
}

export interface MoodleGradeItem {
  id: number;
  itemname: string | null;
  itemtype: string; // 'mod' | 'course' | 'category'
  itemmodule?: string | null;
  iteminstance?: number;
  cmid?: number;
  graderaw?: number | null;
  gradeformatted?: string;
  grademin?: number;
  grademax?: number;
  percentageformatted?: string;
  feedback?: string;
  gradedatesubmitted?: number | null;
  gradedategraded?: number | null;
}

export interface MoodleForum {
  id: number;
  course: number;
  type: string; // 'news' | 'general' | ...
  name: string;
  intro?: string;
  cmid: number;
  numdiscussions?: number;
}

export interface MoodleForumDiscussion {
  id: number;
  name: string;
  discussion: number;
  timemodified: number;
  created: number;
  subject: string;
  message: string;
  userfullname: string;
  usermodifiedfullname?: string;
  numreplies: number;
  pinned?: boolean;
  attachments?: MoodleFileAttachment[];
}

export interface MoodleForumPost {
  id: number;
  discussionid?: number;
  parentid?: number | null;
  hasparent?: boolean;
  timecreated: number;
  timemodified?: number;
  subject: string;
  message: string;
  author?: {
    id?: number;
    fullname?: string;
  };
  userfullname?: string;
  attachments?: MoodleFileAttachment[];
}

export interface MoodleQuiz {
  id: number;
  course: number;
  coursemodule: number;
  name: string;
  intro?: string;
  timeopen: number;
  timeclose: number;
  timelimit: number;
  preferredbehaviour?: string;
  attempts: number;
  grademethod?: number;
  grade?: number;
  sumgrades?: number;
}

export interface MoodleNotification {
  id: number;
  useridfrom?: number;
  useridto?: number;
  subject: string;
  shortenedsubject?: string;
  text?: string;
  fullmessage?: string;
  fullmessagehtml?: string;
  smallmessage?: string;
  contexturl?: string;
  contexturlname?: string;
  timecreated: number;
  read: boolean;
  component?: string;
  eventtype?: string;
}
