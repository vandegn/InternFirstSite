// Data tables behind the match score (lib/matching.ts). These are data, not
// code: edit a row to change how two skills relate, and nothing else needs to
// move. Every skill name is written exactly as it appears in the master list
// (public/skills.json plus SKILLS in constants.ts) — matching-data.test.ts
// fails if a name here isn't on that list.
//
// Starter set from the appendix of "Internship Matching Algorithm - Design
// Spec" (Nov 25, 2026). A skill that appears in none of these tables matches
// only itself.
//
// The major -> industry tables (MAJOR_INDUSTRY_FIT), the industry neighbours
// and the industry keywords live in constants.ts beside INDUSTRIES.

// ---- 1. Alias groups (Direct, 1 point) ----
// Different names on the list for the same skill. The key is the canonical
// name; every skill is mapped to its canonical name before anything else.
export const SKILL_ALIASES: Record<string, string[]> = {
  'SQL': ['Structured query language SQL'],
  'AWS': ['Amazon Web Services AWS software'],
  'Azure': ['Microsoft Azure software'],
  'Power BI': ['Microsoft Power BI'],
  'Data Analysis': ['Data analytics'],
  'Data Visualization': ['Data visualisation software'],
  'Java': ['Oracle Java'],
  '.NET': ['Microsoft .NET Framework'],
  'Angular': ['Google Angular'],
  'Bash': ['Shell/Bash', 'Shell script', 'UNIX Shell'],
  'Jenkins': ['Jenkins CI'],
  'Terraform': ['IBM Terraform'],
  'MATLAB': ['The MathWorks MATLAB'],
  'SPSS': ['IBM SPSS Statistics'],
  'SAS': ['Statistical analysis system software'],
  'AutoCAD': ['Autodesk AutoCAD'],
  'Revit': ['Autodesk Revit'],
  'SolidWorks': ['Dassault Systemes SolidWorks'],
  'SketchUp': ['Trimble SketchUp Pro'],
  'CAD software': ['CADD software'],
  '3D Modeling': ['3D modelling'],
  'GIS/ArcGIS': ['ESRI ArcGIS software'],
  'Microsoft Office software': ['Office software'],
  'Project Management': ['Project management principles', 'Project management methodology'],
  'Social Media Marketing': ['Social media marketing techniques'],
  'Supply chain management': ['Supply chain principles'],
  'Accounting': ['Accounting techniques'],
  'Communication': ['Communication principles'],
  'Teamwork': ['Teamwork principles'],
  'Leadership': ['Leadership principles'],
  'Blockchain applications': ['Blockchain application areas', 'Blockchain concept application'],
  'Electroplating': ['Electroplating processes'],
};

// ---- One-way pairs ----
// A student with the stronger skill fully satisfies a posting that asks for
// the base skill (1 point). The reverse direction is Related (1/2 point).
export const STRONGER_SKILLS: { stronger: string; satisfies: string }[] = [
  { stronger: 'Excel (Advanced)', satisfies: 'Microsoft Excel' },
];

// ---- 2. Parent links ----
// A child on the student's profile is Direct (1 point) toward its parent on
// the posting, because the tool proves the broader skill. A parent on the
// student's profile is Related (1/2 point) toward a child on the posting.
export const SKILL_PARENTS: Record<string, string[]> = {
  'Data Visualization': ['Tableau', 'Power BI'],
  'Data Analysis': ['Pandas', 'Excel (Advanced)'],
  'Machine Learning': ['Deep learning', 'TensorFlow', 'PyTorch', 'Scikit-learn', 'Natural Language Processing', 'Computer Vision'],
  'Python': ['Pandas', 'NumPy', 'Django', 'Flask'],
  'JavaScript': ['TypeScript', 'React', 'Vue.js', 'Angular', 'Node.js'],
  'Database': ['MySQL', 'PostgreSQL', 'Microsoft SQL Server', 'Oracle Database', 'MongoDB'],
  'CI/CD': ['Jenkins', 'Atlassian Bamboo'],
  'UI/UX Design': ['Figma', 'Sketch', 'Wireframing', 'Prototyping'],
  'Graphic design': ['Adobe Photoshop', 'Adobe Illustrator', 'Adobe InDesign', 'Canva'],
  'Digital Marketing': ['SEO/SEM', 'Email Marketing', 'Social Media Marketing', 'Online ads campaign techniques', 'Content marketing strategy', 'Google Analytics'],
  'Customer relationship management': ['Salesforce software', 'HubSpot software', 'Microsoft Dynamics'],
  'CAD software': ['AutoCAD', 'SolidWorks', 'Autodesk Inventor', 'Revit', 'SketchUp'],
  'Project Management': ['Microsoft Project', 'Atlassian JIRA'],
  'Communication': ['Written Communication', 'Public Speaking', 'Business communication'],
};

// ---- 3. Substitute sets (Related, 1/2 point) ----
// Tools that do the same job.
export const SKILL_SUBSTITUTES: Record<string, string[]> = {
  'BI tools': ['Tableau', 'Power BI'],
  'Spreadsheets': ['Microsoft Excel', 'Google Sheets'],
  'Word processing': ['Microsoft Word', 'Google Docs'],
  'Office suites': ['Microsoft Office software', 'Google Workspace software'],
  'Stats packages': ['SPSS', 'Stata', 'SAS'],
  'Relational databases': ['MySQL', 'PostgreSQL', 'Microsoft SQL Server', 'Oracle Database', 'IBM DB2', 'Teradata Database'],
  'NoSQL databases': ['MongoDB', 'Amazon DynamoDB', 'Apache Cassandra'],
  'Backend services': ['Firebase', 'Supabase'],
  'Version control': ['Git', 'GitHub', 'GitLab', 'Atlassian Bitbucket'],
  'CI servers': ['Jenkins', 'Atlassian Bamboo'],
  'ML frameworks': ['TensorFlow', 'PyTorch'],
  'Python web': ['Django', 'Flask'],
  'CSS frameworks': ['Bootstrap', 'Tailwind CSS'],
  'Cross-platform mobile': ['Flutter', 'React Native'],
  'Android': ['Android Development', 'Google Android'],
  'iOS': ['iOS Development', 'Apple iOS'],
  'UI design tools': ['Figma', 'Sketch'],
  'CRM tools': ['Salesforce software', 'HubSpot software', 'Microsoft Dynamics'],
  'Mechanical CAD': ['SolidWorks', 'Autodesk Inventor'],
  'Social media': ['Social Media Marketing', 'Social media management'],
  'Conflict': ['Conflict management', 'Conflict Resolution'],
};

// ---- 4. Families (Related, 1/2 point) ----
// Skills that share foundations. Each skill belongs to at most one family.
export const SKILL_FAMILIES: Record<string, string[]> = {
  'Programming languages': ['Python', 'Java', 'C#', 'C++', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'Ruby', 'PHP', 'Kotlin', 'Swift', 'Scala', 'Dart', 'Perl'],
  'Web front end': ['React', 'Vue.js', 'Angular', 'Svelte', 'Next.js', 'jQuery', 'Hypertext markup language HTML', 'Cascading style sheets CSS', 'Bootstrap', 'Tailwind CSS'],
  'Web back end': ['Node.js', 'Express.js', 'Django', 'Flask', 'Spring Boot', 'Ruby on Rails', 'Laravel', 'Microsoft ASP.NET', '.NET', 'GraphQL'],
  'Mobile': ['Android Development', 'iOS Development', 'Flutter', 'React Native'],
  'Databases': ['SQL', 'Database', 'MySQL', 'PostgreSQL', 'Microsoft SQL Server', 'Oracle Database', 'MongoDB', 'Redis', 'Elasticsearch'],
  'Cloud and DevOps': ['AWS', 'Azure', 'Google Cloud', 'Docker', 'Kubernetes', 'Terraform', 'Ansible software', 'CI/CD', 'Jenkins', 'Linux'],
  'Data analysis and BI': ['Data Analysis', 'Statistics', 'Quantitative analysis', 'Business intelligence', 'Data Visualization', 'Tableau', 'Power BI', 'Microsoft Excel', 'Excel (Advanced)', 'Google Sheets', 'SPSS', 'Stata', 'SAS'],
  'Machine learning': ['Machine Learning', 'Deep learning', 'Artificial neural networks', 'Natural Language Processing', 'Computer Vision', 'Data science', 'TensorFlow', 'PyTorch', 'Scikit-learn', 'Pandas', 'NumPy', 'Jupyter Notebooks'],
  'Design': ['Graphic design', 'UI/UX Design', 'Figma', 'Sketch', 'Wireframing', 'Prototyping', 'Adobe Photoshop', 'Adobe Illustrator', 'Adobe InDesign', 'Canva', 'Typography'],
  'Marketing': ['Digital Marketing', 'SEO/SEM', 'Email Marketing', 'Social Media Marketing', 'Content marketing strategy', 'Copywriting', 'Content Writing', 'Google Analytics', 'Marketing analytics', 'Web analytics', 'Market Research', 'HubSpot software'],
  'Finance and accounting': ['Accounting', 'Financial Analysis', 'Financial Modeling', 'Budgeting', 'Financial statements', 'Financial forecasting', 'Internal auditing', 'Audit techniques', 'Intuit QuickBooks'],
  'CAD and 3D': ['CAD software', 'AutoCAD', 'SolidWorks', 'Autodesk Inventor', 'Revit', 'SketchUp', 'Bentley MicroStation', '3D Modeling', 'Technical drawings'],
};

// ---- Reading skills out of free text ----

// Skill names that are also everyday words. They count when the student lists
// them (or tags a project with them) but are never read out of a sentence:
// "React to feedback" is not the React framework.
export const EVERYDAY_WORD_SKILLS: string[] = [
  // From the design spec
  'Go', 'Swift', 'Ruby', 'Chef', 'Sketch', 'Logic', 'Energy',
  // Same problem, found by reading the single-word names on the master list
  'Rust', 'Dart', 'Bash', 'Blender', 'Bootstrap', 'Flask', 'Flutter', 'Puppet', 'React',
  'Slack', 'Zoom', 'Polish', 'Dies', 'Cameras', 'Migration', 'History', 'Greek',
  'Coining', 'Crimping', 'Morality', 'Percolation', 'Spelling', 'Grammar', 'Medicines',
  'Literature', 'Politics', 'Consultation', 'Surveying', 'Angular',
];

// Skill names whose loose-ending form is a different everyday word
// (Accounting / "accounts", Sales / "sale"). They are read out of text
// only when written exactly; every other skill tolerates word endings
// (audit / auditing, budget / budgeting).
export const EXACT_FORM_SKILLS: string[] = [
  'Accounting', 'Sales', 'Securities', 'Ethics', 'Statistics', 'Mechanics',
  'Electronics', 'Optics', 'Logistics',
];

// How a skill is usually written in a sentence, when that differs from its
// master-list name: "Proficiency in Excel and PowerPoint", "experience with
// Salesforce". Used only for reading free text (a posting's description, a
// student's experience), and matched with the exact capitalisation given here,
// because several of them are everyday words in lower case ("excel at").
// Not in the design spec's appendix: added after running the formula on real
// postings, none of which spell out "Microsoft Excel".
export const SKILL_WRITTEN_FORMS: Record<string, string[]> = {
  'Microsoft Excel': ['Excel'],
  'Excel (Advanced)': ['Advanced Excel'],
  'Microsoft PowerPoint': ['PowerPoint', 'Powerpoint'],
  'Microsoft Word': ['MS Word'],
  'Microsoft Office software': ['Microsoft Office', 'MS Office'],
  'Google Workspace software': ['Google Workspace', 'G Suite'],
  'Adobe Photoshop': ['Photoshop'],
  'Adobe InDesign': ['InDesign'],
  'Intuit QuickBooks': ['QuickBooks', 'Quickbooks'],
  'Salesforce software': ['Salesforce'],
  'HubSpot software': ['HubSpot', 'Hubspot'],
  'Customer relationship management': ['CRM'],
  'Atlassian JIRA': ['Jira', 'JIRA'],
  'Atlassian Bitbucket': ['Bitbucket'],
  'Ansible software': ['Ansible'],
  'Hypertext markup language HTML': ['HTML', 'HTML5'],
  'Cascading style sheets CSS': ['CSS', 'CSS3'],
  'GIS/ArcGIS': ['ArcGIS', 'GIS'],
  'SEO/SEM': ['SEO', 'SEM'],
  'AWS': ['Amazon Web Services'],
  'Google Cloud': ['GCP'],
  'Power BI': ['PowerBI'],
  'Microsoft SQL Server': ['SQL Server'],
};

// ---- Experience ----

// Title words that say nothing about the role itself. Ignored when checking
// whether an experience title shares a role word with the posting title.
export const GENERIC_TITLE_WORDS: string[] = [
  'intern', 'interns', 'internship', 'trainee', 'apprentice', 'fellow', 'fellowship', 'coop',
  'summer', 'fall', 'spring', 'winter', 'seasonal', 'remote', 'hybrid', 'onsite',
  'paid', 'unpaid', 'part', 'full', 'time', 'temporary',
  'junior', 'senior', 'assistant', 'associate', 'entry', 'level', 'lead', 'leader', 'head', 'chief',
  'manager', 'management', 'coordinator', 'specialist', 'representative', 'officer', 'director',
  'president', 'vice', 'treasurer', 'secretary', 'chair', 'captain', 'founder', 'member', 'volunteer',
  'student', 'undergraduate', 'graduate', 'staff', 'worker', 'employee', 'team', 'group', 'crew',
  'club', 'society', 'association', 'organization', 'committee', 'chapter', 'council', 'board',
  'project', 'projects', 'program', 'class', 'course', 'capstone', 'personal', 'independent',
  'certification', 'certificate', 'certified', 'professional', 'general', 'internal', 'international',
  'national', 'university', 'college', 'campus', 'school', 'department', 'office', 'company',
  // Too broad to say what the role is ("Business Analyst" vs "Business Card Pitch")
  'business', 'corporate', 'global', 'digital', 'system', 'systems', 'information', 'services',
];

// A role containing one of these words is a leadership role in an
// organization (0.6); any other role, or none, is membership (0.3).
export const LEADERSHIP_ROLE_WORDS: string[] = [
  'president', 'vice president', 'vp', 'treasurer', 'secretary', 'chair', 'chairman', 'chairwoman',
  'chairperson', 'co-chair', 'captain', 'founder', 'co-founder', 'cofounder', 'director', 'officer',
  'lead', 'leader', 'head', 'manager', 'coordinator', 'organizer', 'editor', 'senator',
  'executive', 'exec', 'chief', 'commander', 'board',
];

// ---- Logistics ----

// Career-survey length answers vs. the listing durations they satisfy.
export const SURVEY_DURATION_TO_LISTING: Record<string, string[]> = {
  '1_month': ['1-3 months', 'Summer'],
  '3_months': ['1-3 months', '3-6 months', 'Summer', 'Fall Semester', 'Spring Semester'],
  '6_months': ['3-6 months', '6+ months', 'Year-round'],
  '12_months': ['6+ months', 'Year-round'],
};

// School -> city, for the Location part of Logistics (a posting in the
// school's city counts as nearby). The bundled school list
// (src/data/us-schools.json) has id / name / state only, so this is empty for
// now and Location falls back to same-state. Keyed by students.school_id.
export const SCHOOL_CITIES: Record<number, string> = {};

// State name -> postal code. Schools are stored with the full state name
// ("North Carolina", as in us-schools.json) and postings with the two-letter
// code ("NC"), so both are reduced to the code before they are compared.
export const US_STATE_CODES: Record<string, string> = {
  'alabama': 'AL', 'alaska': 'AK', 'arizona': 'AZ', 'arkansas': 'AR', 'california': 'CA', 'colorado': 'CO',
  'connecticut': 'CT', 'delaware': 'DE', 'district of columbia': 'DC', 'florida': 'FL', 'georgia': 'GA',
  'hawaii': 'HI', 'idaho': 'ID', 'illinois': 'IL', 'indiana': 'IN', 'iowa': 'IA', 'kansas': 'KS',
  'kentucky': 'KY', 'louisiana': 'LA', 'maine': 'ME', 'maryland': 'MD', 'massachusetts': 'MA',
  'michigan': 'MI', 'minnesota': 'MN', 'mississippi': 'MS', 'missouri': 'MO', 'montana': 'MT',
  'nebraska': 'NE', 'nevada': 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM',
  'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND', 'ohio': 'OH', 'oklahoma': 'OK',
  'oregon': 'OR', 'pennsylvania': 'PA', 'puerto rico': 'PR', 'rhode island': 'RI', 'south carolina': 'SC',
  'south dakota': 'SD', 'tennessee': 'TN', 'texas': 'TX', 'utah': 'UT', 'vermont': 'VT', 'virginia': 'VA',
  'washington': 'WA', 'west virginia': 'WV', 'wisconsin': 'WI', 'wyoming': 'WY',
};
