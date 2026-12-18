export interface StudentInfo {
  name: string;
  enrollment: string;
  branch: string;
  semester?: string;
}

export interface AttendanceRecord {
  subject: string;
  percentage: number;
  lecturePercent: number;
  tutorialPercent: number;
  practicalPercent: number;
  classesHeld: number;
  classesAttended: number;
  safeBunksLeft: number;
  detailLink?: string;
}

export interface AttendanceDetailItem {
  date: string;
  status: "Present" | "Absent";
  type: string;
}

export interface AttendanceDetailsResponse {
  subject: string;
  classesHeld: number;
  classesAttended: number;
  percentage: number;
  logs: AttendanceDetailItem[];
}

export interface SemesterRecord {
  semester: number;
  sgpa: number;
  cgpa: number;
  credits: number;
  earnedCredits: number;
}

export interface MarksRegistration {
  registrationid: string;
  registrationcode?: string;
  registrationdesc?: string;
}

export interface PerformanceData {
  marksRegistrationId?: string;
  marksSemester?: string;
  marksPartial?: boolean;
  marksFetchedAt?: number;
  currentSgpa: number;
  cgpa: number;
  semesters: SemesterRecord[];
  recentMarks?: Array<{
    subject: string;
    marks: number;
    code?: string;
    event?: string;
    max?: number;
  }>;
}

export interface NoticeRecord {
  title: string;
  date: string;
  link: string;
}

export interface RegisteredCourse {
  code: string;
  title: string;
  type: "Theory" | "Practical" | "Project" | "Unknown";
  credits: number;
}

export interface MarkComponent {
  name: string;
  obtained: number;
  max: number;
}

export interface DetailedCourseMarks {
  subject: string;
  code: string;
  components: MarkComponent[];
  total: number;
}

export interface DashboardResponse {
  attendanceRegistrations?: MarksRegistration[];
  marksRegistrations?: MarksRegistration[];
  student: StudentInfo;
  attendance: AttendanceRecord[];
  performance: PerformanceData;
  notices: NoticeRecord[];
  courses: RegisteredCourse[];
  detailedMarks: DetailedCourseMarks[];
}

export interface ExamSemester {
  registrationid: string;
  registrationcode?: string;
  registrationdesc: string;
  registrationdateto?: string | number;
  registrationdatefrom?: string | number;
}

export interface ExamEvent {
  exameventid: string;
  exameventdesc: string;
}

export interface ExamScheduleItem {
  subject: string;
  datetime: string;
  datetimeupto: string;
  roomcode: string;
  seatno: string;
}

export interface ExamScheduleResponse {
  currentSemester?: string;
  semester: string;
  event: string;
  items: ExamScheduleItem[];
  availableEvents?: ExamEvent[];
  availableSemesters?: ExamSemester[];
  registrationid?: string;
  exameventid?: string;
}

export interface GradeSubject {
  subjectdesc: string;
  subjectcode: string;
  grade: string;
  gradepoint: number;
  credits: number | null;
  status: string;
}

export interface GradeCardResponse {
  registrationId?: string;
  semester: string;
  sgpa: number;
  cgpa: number;
  subjects: GradeSubject[];
}
