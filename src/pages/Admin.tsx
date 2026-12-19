import { Logo } from "@/components/Logo";
import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { User } from "@supabase/supabase-js";
import {
  Building2,
  School,
  Users,
  Shield,
  ShieldCheck,
  Activity,
  FileText,
  LayoutDashboard,
  Briefcase,
  ClipboardList,
  BarChart3,
  LogOut,
  RefreshCw,
  ArrowLeft,
  Trash2,
  Edit3,
  UserPlus,
  Ban,
  Check,
  Search,
  ShieldAlert,
  Download,
  Share2,
  Lock,
  TrendingUp,
  Award,
  Crown,
  Settings as SettingsIcon,
} from "lucide-react";

import { SEO } from "@/components/SEO";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { captureAppError } from "@/lib/errorTelemetry";
import { STUDIO_SECTIONS, isStudioSection, studioPath } from "@/lib/studioRoutes";
import { StudioOverview } from "@/components/studio/StudioOverview";
import { useSetCurves } from "@/components/CurvesContext";

import { directoryRole, directoryStatusLabels, roleLabel, directoryDate, directoryCSV, mayManageDirectoryUser, type DirectoryCursor, type UserWithRoles } from "@/lib/userDirectory";

type CollegeItem = {
  id: string; name: string; location: string; courses: string[];
  description?: string | null; cutoffs?: string | null; latitude?: number | null; longitude?: number | null; created_at?: string;
};
type SchoolItem = {
  id: string; name: string; location: string; board?: string | null;
  description?: string | null; grade_11_cutoff?: number | null; latitude?: number | null; longitude?: number | null; created_at?: string;
};
type CareerItem = {
  id: string; title: string; category: string; salary: string; demand: string; education: string;
};
type ActivityLogEntry = {
  id: string; user_id: string; action: string; details: any;
  ip_address?: string | null; user_agent?: string | null; created_at: string;
};
type AuditLogEntry = {
  id: string; user_id: string | null; target_user_id: string | null;
  action: string; before_snapshot: any; after_snapshot: any;
  ip_address?: string | null; user_agent?: string | null; created_at: string;
};
type CareerHistoryEntry = {
  id: string; user_id: string; education_level: string;
  top_recommendation: string | null; top_match_percent: number | null;
  all_recommendations: any; created_at: string;
};
type SharedResultEntry = {
  id: string; slug: string; user_id: string | null; education_level: string;
  top_recommendation: string | null; top_match_percent: number | null;
  strengths: string | null; recommendations: any;
  display_name: string | null; created_at: string;
};
type RolePermissionEntry = {
  id: string; role: string; permission: string; created_at: string | null;
};

// ─── CSV EXPORT UTILITY ──────────────────────────────────────────────────────

const downloadCSV = (data: Record<string, any>[], filename: string) => {
  if (!data.length) return;
  const keys = Object.keys(data[0]);
  const csv = [
    keys.join(","),
    ...data.map(row => keys.map(k => {
      const val = row[k];
      const str = val === null || val === undefined ? "" : typeof val === "object" ? JSON.stringify(val) : String(val);
      // Excel and spreadsheet apps can evaluate formulas from untrusted user fields.
      const safe = /^[\s]*[=+@-]/.test(str) ? "'" + str : str;
      return `"${safe.replace(/"/g, '""')}"`;
    }).join(","))
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `${filename}_${new Date().toISOString().slice(0,10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
};

// ─── COMPONENT ───────────────────────────────────────────────────────────────

const Admin = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [activeOwnerEmail, setActiveOwnerEmail] = useState<string>("");
  // Fail-closed: admin chrome stays hidden until the database confirms the role.
  const [isAdmin, setIsAdmin] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const tabFromPath = () => {
    const segments = location.pathname.split("/").filter(Boolean);
    const requested = segments[0] === "admin" ? segments[1] : segments[0];
    return isStudioSection(requested) ? requested : "overview";
  };
  // The URL is the single source of truth: no navigation state synchronization effect.
  const activeTab = tabFromPath();
  const openTab = (tab: string) => {
    if (!isStudioSection(tab)) return;
    navigate(studioPath(tab, isAdminDomain));
  };

  // Data state
  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [searchUser, setSearchUser] = useState("");
  const [directoryQuery,setDirectoryQuery]=useState("");
  const [roleFilter,setRoleFilter]=useState("all");
  const [statusFilter,setStatusFilter]=useState("all");
  const [cursorTrail,setCursorTrail]=useState<Array<DirectoryCursor|null>>([null]);
  const userPage=cursorTrail.length;
  const [userAction,setUserAction]=useState<string|null>(null);
  const [userNext,setUserNext]=useState(false);
  const [userListError,setUserListError]=useState(false);
  const userRequest=useRef(0);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserRole, setNewUserRole] = useState("student");

  const [colleges, setColleges] = useState<CollegeItem[]>([]);
  const [collegeName, setCollegeName] = useState("");
  const [collegeLocation, setCollegeLocation] = useState("");
  const [collegeCourses, setCollegeCourses] = useState("");
  const [collegeDesc, setCollegeDesc] = useState("");
  const [collegeCutoffs, setCollegeCutoffs] = useState("");
  const [editingCollegeId, setEditingCollegeId] = useState<string | null>(null);

  const [schools, setSchools] = useState<SchoolItem[]>([]);
  const [schoolName, setSchoolName] = useState("");
  const [schoolLocation, setSchoolLocation] = useState("");
  const [schoolBoard, setSchoolBoard] = useState("");
  const [schoolDesc, setSchoolDesc] = useState("");
  const [schoolCutoff, setSchoolCutoff] = useState("");
  const [editingSchoolId, setEditingSchoolId] = useState<string | null>(null);

  const [careers, setCareers] = useState<CareerItem[]>([]);
  const [careerTitle, setCareerTitle] = useState("");
  const [careerCategory, setCareerCategory] = useState("");
  const [careerSalary, setCareerSalary] = useState("");
  const [careerEducation, setCareerEducation] = useState("");
  const [careerDemand, setCareerDemand] = useState("High");
  const [editingCareerId, setEditingCareerId] = useState<string | null>(null);

  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUserDisplayName, setEditUserDisplayName] = useState("");
  const [editUserBio, setEditUserBio] = useState("");
  const [editUserPhone, setEditUserPhone] = useState("");
  const [editUserLocation, setEditUserLocation] = useState("");

  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [careerHistory, setCareerHistory] = useState<CareerHistoryEntry[]>([]);
  const [sharedResults, setSharedResults] = useState<SharedResultEntry[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RolePermissionEntry[]>([]);
  const [searchLogs, setSearchLogs] = useState("");

  // New permission form
  const [newPermRole, setNewPermRole] = useState("user");
  const [newPermission, setNewPermission] = useState("view_all");

  const isAdminDomain = window.location.hostname === 'admin.zertainity.in';

  // ─── BACKGROUND CURVES ────────────────────────────────────────────────────
  const setCurves = useSetCurves();
  useEffect(() => {
    setCurves([
      { d: "M -160 220 C -40 160, 120 140, 320 180 S 600 280, 900 220", strokeOpacity: 0.16, strokeWidth: 5 },
      { d: "M -160 220 C -40 160, 120 140, 320 180 S 600 280, 900 220", strokeOpacity: 0.45, strokeWidth: 1.4 },
    ]);
    return () => setCurves([]);
  }, [setCurves]);

  // ─── AUTH CHECK ────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    let requestId = 0;
    const checkAuth = async () => {
      const currentRequest = ++requestId;
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!session?.user) {
          if (!cancelled && currentRequest === requestId) { setUser(null); setIsAdmin(false); setIsOwner(false); setActiveOwnerEmail(""); }
          return;
        }
        const { data: verified, error: verifyError } = await supabase.auth.getUser();
        if (verifyError || !verified.user?.email_confirmed_at || verified.user.id !== session.user.id) throw verifyError || new Error("Verified session required");
        const { data: roles, error: roleError } = await supabase.from("user_roles")
          .select("role").eq("user_id", verified.user.id);
        if (roleError) throw roleError;
        if (cancelled || currentRequest !== requestId) return;
        const names = (roles ?? []).map(row => row.role);
        setUser(verified.user);
        setActiveOwnerEmail(verified.user.email ?? "");
        setIsOwner(names.includes("owner"));
        setIsAdmin(names.includes("admin") || names.includes("owner"));
      } catch (err) {
        console.warn("Admin authorization check failed", err);
        if (!cancelled && currentRequest === requestId) {
          setUser(null); setIsOwner(false); setIsAdmin(false);
        }
      } finally { if (!cancelled && currentRequest === requestId) setLoading(false); }
    };
    void checkAuth();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      // Never make Supabase API calls inside the auth state callback.
      ++requestId; setIsAdmin(false); setIsOwner(false); setUser(null); setLoading(true);
      window.setTimeout(() => { if (!cancelled) void checkAuth(); }, 0);
    });
    return () => { cancelled = true; subscription.unsubscribe(); };
  }, []);

  // ─── FETCH FUNCTIONS ───────────────────────────────────────────────────────

  const fetchUsers = useCallback(async () => {
    const request=++userRequest.current;
    setLoadingUsers(true);setUserListError(false);
    try {
      const {data,error}=await supabase.functions.invoke("list-users-v2",{body:{search:directoryQuery,role:roleFilter,status:statusFilter,cursor:cursorTrail[cursorTrail.length-1]}});
      if(error || !Array.isArray(data?.users))throw error || new Error("Directory unavailable");
      if(request!==userRequest.current)return;
      setUsers(data.users.map((u: UserWithRoles)=>({
        ...u, email:u.email||"",display_name:u.display_name||"",roles:u.roles||[],providers:u.providers||[],
        is_suspended:Boolean(u.is_suspended),auth_banned:Boolean(u.auth_banned),has_profile:Boolean(u.has_profile)
      })));
      setUserNext(data.has_next===true);
    } catch {if(request===userRequest.current){setUsers([]);setUserNext(false);setUserListError(true);}}
    finally {if(request===userRequest.current)setLoadingUsers(false);}
  }, [directoryQuery,roleFilter,statusFilter,cursorTrail,setLoadingUsers,setUserListError,setUsers,setUserNext]);

  const resetDirectoryPage = () => {
    ++userRequest.current;
    setUsers([]);setUserNext(false);setLoadingUsers(true);setCursorTrail([null]);
  };
  const canManageUser = (target: UserWithRoles) => mayManageDirectoryUser(user?.id,isOwner,target);


  const fetchColleges = useCallback(async () => {
    try {
      const { data } = await supabase.from('colleges').select('*').order('created_at', { ascending: false });
      if (data?.length) setColleges(data.map(c => ({
        id: c.id, name: c.name, location: c.location, courses: c.courses || [],
        description: c.description || "", cutoffs: c.cutoffs || "",
        latitude: c.latitude, longitude: c.longitude, created_at: c.created_at
      })));
    } catch (e) { console.warn("fetchColleges:", e); }
  }, [setColleges]);

  const fetchSchools = useCallback(async () => {
    try {
      const { data } = await supabase.from('schools').select('*').order('created_at', { ascending: false });
      if (data?.length) setSchools(data.map(s => ({
        id: s.id, name: s.name, location: s.location, board: s.board || "CBSE",
        description: s.description || "", grade_11_cutoff: s.grade_11_cutoff,
        latitude: s.latitude, longitude: s.longitude, created_at: s.created_at
      })));
    } catch (e) { console.warn("fetchSchools:", e); }
  }, [setSchools]);

  const fetchCareers = useCallback(async () => {
    try {
      const { data } = await supabase.from('careers').select('*').order('created_at', { ascending: false });
      if (data) setCareers(data.map(c => ({
        id: c.id, title: c.name, category: c.category, salary: c.salary_entry || "", demand: c.demand || "High", education: c.education || ""
      })));
    } catch (e) { console.warn("fetchCareers:", e); }
  }, [setCareers]);

  const fetchActivityLogs = useCallback(async () => {
    try {
      const { data } = await supabase.from('user_activity_log').select('*').order('created_at', { ascending: false }).limit(200);
      if (data) setActivityLogs(data);
    } catch (e) { console.warn("fetchActivityLogs:", e); }
  }, [setActivityLogs]);

  const fetchAuditLogs = useCallback(async () => {
    try {
      const { data } = await supabase.from('audit_log').select('*').order('created_at', { ascending: false }).limit(200);
      if (data) setAuditLogs(data);
    } catch (e) { console.warn("fetchAuditLogs:", e); }
  }, [setAuditLogs]);

  const fetchCareerHistory = useCallback(async () => {
    try {
      const { data } = await supabase.from('career_history').select('*').order('created_at', { ascending: false }).limit(500);
      if (data) setCareerHistory(data);
    } catch (e) { console.warn("fetchCareerHistory:", e); }
  }, [setCareerHistory]);

  const fetchSharedResults = useCallback(async () => {
    try {
      const { data } = await supabase.from('shared_results').select('*').order('created_at', { ascending: false }).limit(500);
      if (data) setSharedResults(data);
    } catch (e) { console.warn("fetchSharedResults:", e); }
  }, [setSharedResults]);

  const fetchRolePermissions = useCallback(async () => {
    try {
      const { data } = await supabase.from('role_permissions').select('*').order('created_at', { ascending: false });
      if (data) setRolePermissions(data);
    } catch (e) { console.warn("fetchRolePermissions:", e); }
  }, [setRolePermissions]);

  // Load only the active workspace section. Keeping eight Realtime streams
  // alive across every page caused unnecessary queries and mobile lag.
  useEffect(() => {
    if (!isAdmin || !user?.id) return;
    const fetchByTable: Array<[string, () => Promise<void>]> = [
      ["user_profiles", fetchUsers],
      ["colleges", fetchColleges],
      ["schools", fetchSchools],
      ["careers", fetchCareers],
      ["user_activity_log", fetchActivityLogs],
      ["audit_log", fetchAuditLogs],
      ["career_history", fetchCareerHistory],
      ["shared_results", fetchSharedResults],
      ["role_permissions", fetchRolePermissions],
    ];
    const required: Record<string, string[]> = {
      overview: [],
      users: ["user_profiles"],
      colleges: ["colleges"],
      schools: ["schools"],
      careers: ["careers"],
      assessments: ["career_history"],
      shared: ["shared_results"],
      logs: ["user_activity_log", "audit_log"],
      permissions: ["role_permissions"],
      export: fetchByTable.map(([table]) => table),
    };
    const tables = new Set(required[activeTab] ?? []);
    const selected = fetchByTable.filter(([table]) => tables.has(table));
    void Promise.allSettled(selected.map(([, load]) => load()));
    // Refresh on navigation or explicit action instead of subscribing to every global row event.
  }, [activeTab, isAdmin, user?.id, fetchUsers, fetchColleges, fetchSchools, fetchCareers,
    fetchActivityLogs, fetchAuditLogs, fetchCareerHistory, fetchSharedResults, fetchRolePermissions]);

  // ─── USER CRUD ─────────────────────────────────────────────────────────────
  // Privileged actions belong to server-side, role-verifying Edge Functions.
  const invokeAdminAction = async (
    functionName: "invite-user" | "update-user-role" | "suspend-user" | "unsuspend-user" | "delete-user",
    body: Record<string, unknown>
  ) => {
    const { data, error } = await supabase.functions.invoke(functionName, { body });
    if (error || data?.error) throw new Error(data?.error || error?.message || "Request rejected");
    return data;
  };

  const onAdminError = (operation: string, error: unknown) => {
    captureAppError(error, "studio.admin-action");
    console.error(operation + " failed", error);
    toast({ title: operation + " failed", description: "The server rejected the request. No local changes were saved.", variant: "destructive" });
  };

  const handleCreateUser = async () => {
    const email = newUserEmail.trim();
    if (userAction) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast({ title: "Valid email required", variant: "destructive" }); return; }
    setUserAction("invite");
    try {
      const result=await invokeAdminAction("invite-user", { email, role: newUserRole === "student" ? "user" : newUserRole });
      await fetchUsers();
      toast(result?.role_assigned===false?{title:"Invitation sent; role not assigned",description:"The account has default student access. Review its role after verification.",variant:"destructive"}:{ title: "Invitation sent", description: email });
      setNewUserEmail(""); setShowAddUserModal(false);
    } catch (error) { onAdminError("Invite user", error); } finally {setUserAction(null);}
  };

  const handleUpdateRole = async (uid: string, email: string, role: string) => {
    const target=users.find(u=>u.id===uid);
    if(userAction || !target || !canManageUser(target) || !isOwner || !["admin","manager","editor","student"].includes(role)) return;
    if(!window.confirm(`Change the role for ${email} to ${role}?`)) return;
    setUserAction(uid);
    try {
      const currentRoles = target.roles;
      const oldRole = currentRoles.find((r) => r !== "user" && r !== "student");
      await invokeAdminAction("update-user-role", { userId: uid, oldRole, newRole: role === "student" ? "user" : role });
      await fetchUsers();
      toast({ title: "Role updated", description: email });
    } catch (error) { onAdminError("Update role", error); } finally {setUserAction(null);}
  };

  const handleToggleSuspend = async (uid: string, email: string, suspended?: boolean) => {
    const target=users.find(u=>u.id===uid);
    if(userAction || !target || !canManageUser(target) || target.auth_banned) return;
    if(!window.confirm(`${suspended?"Reactivate":"Suspend"} ${email}?`)) return;
    setUserAction(uid);
    try {
      await invokeAdminAction(suspended ? "unsuspend-user" : "suspend-user", { userId: uid, reason: "Admin suspension" });
      await fetchUsers();
      toast({ title: suspended ? "Account reactivated" : "Account suspended", description: email });
    } catch (error) { onAdminError("Change account status", error); } finally {setUserAction(null);}
  };

  const handleDeleteUser = async (uid: string, email: string) => {
    const target=users.find(u=>u.id===uid);
    if(userAction || !target || !isOwner || !canManageUser(target)) return;
    if(!window.confirm(`Permanently delete ${email} and associated account data? This cannot be undone.`)) return;
    setUserAction(uid);
    try {
      if (!isOwner) throw new Error("Only owners can delete accounts");
      await invokeAdminAction("delete-user", { userId: uid });
      await fetchUsers();
      toast({ title: "Account deleted", description: email });
    } catch (error) { onAdminError("Delete account", error); } finally {setUserAction(null);}
  };

  // ─── COLLEGE CRUD ──────────────────────────────────────────────────────────

  const handleSaveCollege = async () => {
    if (!collegeName.trim() || !collegeLocation.trim()) { toast({ title: "Error", description: "Name & location required.", variant: "destructive" }); return; }
    const courseList = collegeCourses ? collegeCourses.split(",").map(c => c.trim()) : [];
    const payload = { name: collegeName, location: collegeLocation, courses: courseList, description: collegeDesc || null, cutoffs: collegeCutoffs || null };
    try {
      if (editingCollegeId) {
        const { data, error } = await supabase.from('colleges').update(payload).eq('id', editingCollegeId).select('id');
        if (error || !data?.length) throw error || new Error("No college was updated");
        setColleges(p => p.map(c => c.id === editingCollegeId ? { ...c, ...payload, courses: courseList } : c));
        toast({ title: "College Updated", description: collegeName });
        setEditingCollegeId(null);
      } else {
        const { data, error } = await supabase.from('colleges').insert(payload).select();
        if (error || !data?.length) throw error || new Error("College was not created");
        if (data?.[0]) setColleges(p => [{ ...data[0], courses: data[0].courses || courseList }, ...p]);
        toast({ title: "College Created", description: `${collegeName} saved to Supabase.` });
      }
    } catch (e) { onAdminError("Save college", e); return; }
    setCollegeName(""); setCollegeLocation(""); setCollegeCourses(""); setCollegeDesc(""); setCollegeCutoffs("");
  };

  const handleDeleteCollege = async (id: string, name: string) => {
    try {
      const { data, error } = await supabase.from('colleges').delete().eq('id', id).select('id');
      if (error || !data?.length) throw error || new Error("College was not deleted");
      setColleges(p => p.filter(c => c.id !== id));
      toast({ title: "College Deleted", description: name });
    } catch (e) { onAdminError("Delete college", e); }
  };

  // ─── SCHOOL CRUD ───────────────────────────────────────────────────────────

  const handleSaveSchool = async () => {
    if (!schoolName.trim() || !schoolLocation.trim()) { toast({ title: "Error", description: "Name & location required.", variant: "destructive" }); return; }
    const payload = { name: schoolName, location: schoolLocation, board: schoolBoard || "CBSE", description: schoolDesc || null, grade_11_cutoff: schoolCutoff ? Number(schoolCutoff) : null };
    try {
      if (editingSchoolId) {
        const { data, error } = await supabase.from('schools').update(payload).eq('id', editingSchoolId).select('id');
        if (error || !data?.length) throw error || new Error("No school was updated");
        setSchools(p => p.map(s => s.id === editingSchoolId ? { ...s, ...payload } : s));
        toast({ title: "School Updated", description: schoolName });
        setEditingSchoolId(null);
      } else {
        const { data, error } = await supabase.from('schools').insert(payload).select();
        if (error || !data?.length) throw error || new Error("School was not created");
        if (data?.[0]) setSchools(p => [{ ...data[0] }, ...p]);
        toast({ title: "School Created", description: `${schoolName} saved to Supabase.` });
      }
    } catch (e) { onAdminError("Save school", e); return; }
    setSchoolName(""); setSchoolLocation(""); setSchoolBoard(""); setSchoolDesc(""); setSchoolCutoff("");
  };

  const handleDeleteSchool = async (id: string, name: string) => {
    try {
      const { data, error } = await supabase.from('schools').delete().eq('id', id).select('id');
      if (error || !data?.length) throw error || new Error("School was not deleted");
      setSchools(p => p.filter(s => s.id !== id));
      toast({ title: "School Deleted", description: name });
    } catch (e) { onAdminError("Delete school", e); }
  };

  // ─── USER PROFILE CRUD ─────────────────────────────────────────────────────

  const handleSaveUserProfile = async () => {
    const target=users.find(u=>u.id===editingUserId);
    if (!editingUserId || userAction || !target || !canManageUser(target) || !target.has_profile) return;
    setUserAction(editingUserId);
    try {
      const updates = {
        display_name: editUserDisplayName,
        phone_number: editUserPhone,
        location: editUserLocation,
        bio: editUserBio,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await supabase.functions.invoke('update-user-profile', {
        body: { targetUserId: editingUserId, ...updates },
      });
      if (error || data?.error || data?.updated !== 1) {
        throw new Error(data?.error || error?.message || "No profile was updated");
      }
      await fetchUsers();
      toast({ title: "Success", description: "User profile updated." });
      setEditingUserId(null);
      // Explicit refresh after update
    } catch (e: any) {
      toast({ title: "Error", description: e.message || "Failed to update profile.", variant: "destructive" });
    } finally {setUserAction(null);}
  };

  // ─── CAREER CRUD ───────────────────────────────────────────────────────────

  const handleSaveCareer = async () => {
    if (!careerTitle.trim() || !careerCategory.trim() || !careerEducation.trim()) { toast({ title: "Missing information", description: "Name, category and education are required.", variant: "destructive" }); return; }
    try {
      if (editingCareerId) {
        const { data, error } = await supabase.from('careers').update({
          name: careerTitle.trim(), category: careerCategory.trim(), salary_entry: careerSalary.trim() || null, demand: careerDemand, education: careerEducation.trim()
        }).eq('id', editingCareerId).select('id');
        if (error || !data?.length) throw error || new Error("No career was updated");
        toast({ title: "Career Updated", description: careerTitle });
      } else {
        const { data, error } = await supabase.from('careers').insert({
          name: careerTitle.trim(), category: careerCategory.trim(), salary_entry: careerSalary.trim() || null,
          demand: careerDemand, education: careerEducation.trim()
        }).select('id');
        if (error || data?.length !== 1) throw error || new Error("Career was not created");
        toast({ title: "Career Added", description: careerTitle });
      }
      await fetchCareers();
      setEditingCareerId(null); setCareerTitle(""); setCareerCategory(""); setCareerSalary(""); setCareerEducation(""); setCareerDemand("High");
    } catch (e: any) {
      toast({ title: "Error", description: e.message || "Failed to save career.", variant: "destructive" });
    }
  };

  const handleDeleteCareer = async (id: string, title: string) => {
    try {
      const { data, error } = await supabase.from('careers').delete().eq('id', id).select('id');
      if (error || data?.length !== 1) throw error || new Error("Career was not deleted");
      setCareers(prev => prev.filter(c => c.id !== id));
      toast({ title: "Career Removed", description: title });
    } catch (e: any) {
      toast({ title: "Error", description: e.message || "Failed to delete career.", variant: "destructive" });
    }
  };

  // Student activity, security audit and assessment history are intentionally
  // read-only in Studio. RLS denies direct DELETE; do not surface fake actions
  // or weaken database policies to enable destructive browser writes.

  // ─── ROLE PERMISSIONS CRUD ─────────────────────────────────────────────────

  const handleAddPermission = async () => {
    try {
      const { data, error } = await supabase.from('role_permissions').insert({ role: newPermRole as any, permission: newPermission as any }).select();
      if (error || !data?.length) throw error || new Error("Permission not created");
      if (data?.[0]) setRolePermissions(p => [data[0], ...p]);
      toast({ title: "Permission Added", description: `${newPermRole} → ${newPermission}` });
    } catch (e) { console.warn(e); toast({ title: "Error", description: "May already exist.", variant: "destructive" }); }
  };

  const handleDeletePermission = async (id: string) => {
    try {
      const { data, error } = await supabase.from('role_permissions').delete().eq('id', id).select('id');
      if (error || !data?.length) throw error || new Error("Permission not revoked");
      setRolePermissions(p => p.filter(r => r.id !== id));
      toast({ title: "Permission Revoked" });
    } catch (e) { onAdminError("Revoke permission", e); }
  };
  const getUserName = (uid: string | null) => {
    if (!uid) return "System";
    const u = users.find(x => x.id === uid);
    if (u) return u.display_name || u.email || uid.slice(0, 8) + "…";
    return uid.slice(0, 8) + "…";
  };

  // ─── NAV TABS ──────────────────────────────────────────────────────────────

  const studioIcons = {
    overview: LayoutDashboard, users: Users, colleges: Building2, schools: School,
    careers: Briefcase, assessments: ClipboardList, shared: Share2, logs: Activity,
    permissions: Lock, export: Download,
  };
  const navTabs = STUDIO_SECTIONS.map(section => ({ ...section, icon: studioIcons[section.id] }));



  // ─── RENDER ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <SEO title="Zertainity Control Console" description="Full CRUD admin panel." canonical="/admin" noindex />
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-t-2 border-primary" />
      </div>
    );
  }

  if (!user || !isAdmin) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center gap-4 px-6 text-center">
        <SEO title="Access Denied — Zertainity Control Console" canonical="/admin" noindex />
        <div className="p-3 bg-amber-500/10 rounded-2xl text-amber-600"><ShieldAlert className="h-7 w-7" /></div>
        <div>
          <h1 className="text-xl font-bold">Restricted Console</h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-md">
            This control console is limited to authorized Zertainity administrators. Your access could not be verified.
          </p>
        </div>
        <Button size="sm" className="rounded-full" onClick={async () => { if (user) await supabase.auth.signOut({ scope: "local" }); window.location.replace("/auth"); }}>Sign in to admin console</Button>
        <a className="text-sm text-primary underline-offset-4 hover:underline" href="https://www.zertainity.in/">Back to Zertainity</a>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <SEO title="Zertainity Control Console" description="Full CRUD admin panel." canonical="/admin" noindex />

      {/* Header */}
      <header className="sticky top-0 z-50 backdrop-blur-xl bg-card/80 border-b border-border/40">
        <div className="container mx-auto px-4 sm:px-6 py-3 flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" className="rounded-full" onClick={() => openTab("overview")} aria-label="Admin overview">
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <div className="flex items-center gap-2">
                <Logo className="h-8 w-8" decorative />
                <span className="font-extrabold text-base tracking-tight">Zertainity <span className="text-primary">Studio</span></span>
                <Badge variant="secondary" className="text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20">
                  Verified access
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground">admin.zertainity.in</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-muted/40 p-1.5 px-3 rounded-full border border-border/60">
              <Shield className="h-4 w-4 text-primary shrink-0" />
              <span className="text-xs font-semibold truncate max-w-[180px]">{activeOwnerEmail || "Signed-in admin"}</span>
            </div>
            <Button variant="outline" size="sm" className="rounded-full text-xs" onClick={() => navigate("/settings")}><SettingsIcon className="mr-1.5 h-3.5 w-3.5" /> Settings</Button>
            <a href="https://www.zertainity.in/" className="inline-flex items-center rounded-full border border-border px-4 py-2 text-xs font-semibold transition-colors hover:bg-muted">Main Site ↗</a>
            <Button variant="outline" size="sm" className="rounded-full text-xs" onClick={async () => { await supabase.auth.signOut(); window.location.replace("/auth"); }}><LogOut className="mr-1.5 h-3.5 w-3.5" /> Sign out</Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1580px] flex-1 items-start gap-6 px-4 py-6 md:px-6 lg:px-8">
        <aside className="sticky top-24 hidden w-60 shrink-0 flex-col gap-2 rounded-3xl border border-border/60 bg-card/90 p-4 shadow-sm lg:flex">
          <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.22em] text-muted-foreground">Workspace</p>
          {navTabs.map((tab) => { const Icon = tab.icon; return (
            <button key={tab.id} type="button" onClick={() => openTab(tab.id)} aria-current={activeTab === tab.id ? "page" : undefined}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeTab === tab.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
              <Icon className="h-4 w-4 shrink-0" /> {tab.label}
            </button>
          ); })}
          <div className="mt-3 rounded-2xl border border-primary/10 bg-primary/5 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mb-2 h-5 w-5 text-primary" />
            Access is checked against your verified Supabase role. Content updates are audited.
          </div>
        </aside>
        <section className="min-w-0 flex-1 space-y-6">

        {/* Owner Banner */}
        <div className="p-3 rounded-2xl border border-primary/20 bg-primary/5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-primary/10 rounded-xl text-primary"><ShieldCheck className="h-5 w-5" /></div>
            <div>
              <p className="text-xs font-bold">{isOwner ? "Platform Owner" : "Administrator"}</p>
              <p className="text-[11px] text-muted-foreground">Session: <span className="font-mono text-primary font-semibold">{activeOwnerEmail}</span></p>
            </div>
          </div>
          <Badge className="bg-primary text-primary-foreground text-[10px] rounded-full px-3 py-1 font-semibold">{isOwner ? "Owner" : "Admin"}</Badge>
        </div>

        {/* Nav Tabs */}
        <nav aria-label="Admin sections" className="flex gap-2 overflow-x-auto border-b border-border/50 pb-3 lg:hidden scroll-smooth [scrollbar-width:thin]">
          {navTabs.map(t => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button key={t.id} onClick={() => openTab(t.id)}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-2 rounded-full text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  active ? "bg-primary text-primary-foreground shadow-sm scale-[1.02]" : "bg-muted/40 hover:bg-muted/80 text-foreground border border-border/40"
                }`}>
                <Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            );
          })}
        </nav>

        {/* ━━━ TAB: OVERVIEW ━━━ */}
        {activeTab === "overview" && <StudioOverview user={user} isOwner={isOwner} openTab={openTab} onSettings={() => navigate("/settings")} />}

        {/* ━━━ TAB: USERS ━━━ */}
        {activeTab === "users" && (
          <section className="space-y-5 min-w-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-2xl font-bold tracking-tight">User Directory</h2>
                <p className="text-sm text-muted-foreground mt-1">Search and manage verified accounts, invitations and access.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => {setNewUserRole("student");setShowAddUserModal(true);}} disabled={!!userAction} className="rounded-lg gap-2"><UserPlus className="h-4 w-4" /> Invite user</Button>
                <Button size="sm" variant="outline" onClick={fetchUsers} disabled={loadingUsers || !!userAction} className="rounded-lg gap-2">
                  <RefreshCw className={`h-4 w-4 ${loadingUsers ? 'animate-spin' : ''}`} /> Refresh
                </Button>
                <Button size="sm" variant="outline" disabled={!users.length||loadingUsers||!!userAction} onClick={() => downloadCSV(directoryCSV(users), "users_page_"+userPage)} className="rounded-lg gap-2">
                  <Download className="h-4 w-4" /> Export page
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3" aria-label="Current page summary">
              {[
                {label:"Accounts on page",value:users.length,icon:Users},
                {label:"Verified",value:users.filter(u=>u.status==="active").length,icon:ShieldCheck},
                {label:"Awaiting verification",value:users.filter(u=>u.status==="unverified"||u.status==="invited").length,icon:Activity},
                {label:"Suspended",value:users.filter(u=>u.status==="suspended").length,icon:Ban},
              ].map(item=><Card key={item.label} className="rounded-xl border-border/50 p-4"><item.icon className="h-4 w-4 text-muted-foreground mb-2"/><p className="text-2xl font-semibold tabular-nums">{loadingUsers||userListError?"—":item.value}</p><p className="text-xs text-muted-foreground">{item.label}</p></Card>)}
            </div>
            <Card className="rounded-xl border-border/50 overflow-hidden">
              <div className="p-4 border-b space-y-3">
                <form onSubmit={e=>{e.preventDefault();const term=searchUser.trim();if(term.length>0&&term.length<3){toast({title:"Enter at least 3 characters"});return;}setDirectoryQuery(term);resetDirectoryPage();}} className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input aria-label="Search all users" value={searchUser} maxLength={120} onChange={e => setSearchUser(e.target.value)} placeholder="Search name, email or ID (3+ characters)" className="pl-9 rounded-lg" />
                  </div>
                  <Button type="submit" variant="secondary" disabled={loadingUsers||!!userAction}>Search</Button>
                  <Select value={roleFilter} onValueChange={r=>{setRoleFilter(r);resetDirectoryPage();}} disabled={!!userAction}>
                    <SelectTrigger aria-label="Filter by role" className="w-36 rounded-lg"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">All roles</SelectItem>{["owner","admin","manager","editor","user"].map(r=><SelectItem key={r} value={r}>{roleLabel(r)}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={s=>{setStatusFilter(s);resetDirectoryPage();}} disabled={!!userAction}>
                    <SelectTrigger aria-label="Filter by status" className="w-44 rounded-lg"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">All statuses</SelectItem>{Object.entries(directoryStatusLabels).map(([value,label])=><SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button type="button" variant="ghost" disabled={!!userAction} onClick={()=>{setSearchUser("");setDirectoryQuery("");setRoleFilter("all");setStatusFilter("all");resetDirectoryPage();}}>Clear filters</Button>
                </form>
                {directoryQuery && <p className="text-xs text-muted-foreground">Results for “{directoryQuery}”</p>}
              </div>
              {userListError&&<div role="alert" className="flex items-center justify-between gap-3 bg-destructive/5 p-4 text-sm text-destructive"><span>Directory unavailable. No account changes were made.</span><Button variant="outline" size="sm" onClick={fetchUsers}>Retry</Button></div>}
              <Table className="min-w-[760px]">
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead className="text-xs font-semibold min-w-[230px]">Account</TableHead>
                    <TableHead className="text-xs font-semibold">Role</TableHead>
                    <TableHead className="text-xs font-semibold">Status</TableHead>
                    <TableHead className="text-xs font-semibold">Sign-in</TableHead>
                    <TableHead className="text-xs font-semibold">Joined</TableHead>
                    <TableHead className="text-xs font-semibold text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loadingUsers||userListError||!users.length ? (
                    <TableRow><TableCell colSpan={6} className="text-center py-14 text-sm text-muted-foreground">{loadingUsers?"Loading accounts…":userListError?"Directory unavailable":"No accounts match these filters."}</TableCell></TableRow>
                  ) : users.map(u => {
                    const role=directoryRole(u.roles);
                    const owner=role==="owner";
                    const canManage=canManageUser(u);
                    const multipleRoles=u.roles.filter(r=>r!=="user").length>1;
                    return <TableRow key={u.id} className="border-b border-border/30">
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <span className="flex shrink-0 h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary text-sm font-semibold">{(u.display_name||u.email||"U").slice(0,2).toUpperCase()}</span>
                          <div className="min-w-0">
                            <p className="font-medium text-sm break-words">{u.display_name||u.email.split("@")[0]||"Unnamed account"}{u.id===user.id&&<span className="ml-2 text-xs text-muted-foreground">(You)</span>}{owner&&<Crown className="w-3.5 h-3.5 inline-block ml-1 text-amber-500"/>}</p>
                            <p className="text-xs text-muted-foreground break-all">{u.email||"No email address"}</p>
                            {!u.has_profile&&<p className="text-[11px] text-muted-foreground">Profile not created</p>}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {canManage&&isOwner&&!multipleRoles ? (
                          <Select value={role==="user"?"student":role} disabled={!!userAction} onValueChange={r=>handleUpdateRole(u.id,u.email,r)}>
                            <SelectTrigger aria-label={`Role for ${u.email}`} className="h-8 w-28 text-xs rounded-lg"><SelectValue/></SelectTrigger>
                            <SelectContent>{["admin","manager","editor","student"].map(r=><SelectItem key={r} value={r}>{r==="student"?"Student":roleLabel(r)}</SelectItem>)}</SelectContent>
                          </Select>
                        ) : <div className="flex flex-wrap gap-1">{(u.roles.length?u.roles:["user"]).map(r=><Badge key={r} variant="outline">{roleLabel(r)}</Badge>)}</div>}
                      </TableCell>
                      <TableCell><Badge variant={u.status==="suspended"?"destructive":"outline"} className={u.status==="active"?"text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10":u.status==="invited"||u.status==="unverified"?"text-amber-600 dark:text-amber-400 border-amber-500/30":""}>{directoryStatusLabels[u.status]}</Badge>{u.auth_banned&&<p className="mt-1 text-[11px] text-muted-foreground">Auth restriction</p>}</TableCell>
                      <TableCell><p className="text-xs">{u.providers.length?u.providers.map(r=>r==="github"?"GitHub":roleLabel(r)).join(", "):"Unknown"}</p><p className="text-[11px] text-muted-foreground">{directoryDate(u.last_sign_in_at)}</p></TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground whitespace-nowrap">{directoryDate(u.created_at)}</TableCell>
                      <TableCell className="text-right">
                        {canManage ? <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" aria-label={`Edit profile for ${u.email}`} title="Edit profile" disabled={!!userAction||!u.has_profile} onClick={()=>{
                            setEditingUserId(u.id);setEditUserDisplayName(u.profile_name||"");setEditUserBio(u.bio||"");setEditUserPhone(u.phone_number||"");setEditUserLocation(u.location||"");
                          }}><Edit3 className="h-4 w-4"/></Button>
                          <Button size="icon" variant="ghost" aria-label={`${u.is_suspended?"Reactivate":"Suspend"} ${u.email}`} title={u.auth_banned?"Auth restriction must be managed in Supabase":u.is_suspended?"Reactivate":"Suspend"} disabled={!!userAction||u.auth_banned} onClick={()=>handleToggleSuspend(u.id,u.email,u.is_suspended)}>{u.is_suspended?<Check className="h-4 w-4 text-emerald-500"/>:<Ban className="h-4 w-4 text-amber-500"/>}</Button>
                          {isOwner&&<Button size="icon" variant="ghost" aria-label={`Delete ${u.email}`} title="Delete account" disabled={!!userAction} onClick={()=>handleDeleteUser(u.id,u.email)} className="text-destructive"><Trash2 className="h-4 w-4"/></Button>}
                        </div>:<span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3"/>Protected</span>}
                      </TableCell>
                    </TableRow>
                  })}
                </TableBody>
              </Table>
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-t text-xs text-muted-foreground">
                <span>Page {userPage} · {users.length} accounts displayed · up to 50 per page</span>
                <div className="flex gap-2"><Button size="sm" variant="outline" disabled={loadingUsers||!!userAction||userPage===1} onClick={()=>{++userRequest.current;setLoadingUsers(true);setUsers([]);setCursorTrail(v=>v.slice(0,-1));}}>Previous</Button><Button size="sm" variant="outline" disabled={loadingUsers||!!userAction||!userNext||!users.length} onClick={()=>{const last=users[users.length-1];++userRequest.current;setLoadingUsers(true);setUsers([]);setCursorTrail(v=>[...v,{id:last.id,created_at:last.created_at}]);}}>Next</Button></div>
              </div>
            </Card>
            
            {/* EDIT USER MODAL */}
            <Dialog open={!!editingUserId} onOpenChange={(open) => { if (!open) setEditingUserId(null); }}>
              <DialogContent className="rounded-3xl sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="text-lg font-bold">Edit User Profile</DialogTitle>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  <div className="space-y-1"><Label className="text-xs font-semibold">Display Name</Label><Input value={editUserDisplayName} onChange={e => setEditUserDisplayName(e.target.value)} className="rounded-xl text-xs" /></div>
                  <div className="space-y-1"><Label className="text-xs font-semibold">Phone Number</Label><Input value={editUserPhone} onChange={e => setEditUserPhone(e.target.value)} className="rounded-xl text-xs" /></div>
                  <div className="space-y-1"><Label className="text-xs font-semibold">Location</Label><Input value={editUserLocation} onChange={e => setEditUserLocation(e.target.value)} className="rounded-xl text-xs" /></div>
                  <div className="space-y-1"><Label className="text-xs font-semibold">Bio</Label><Textarea value={editUserBio} onChange={e => setEditUserBio(e.target.value)} className="rounded-xl text-xs" /></div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setEditingUserId(null)} className="rounded-full text-xs">Cancel</Button>
                  <Button onClick={handleSaveUserProfile} disabled={!!userAction} className="rounded-full text-xs">Save Changes</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* ADD USER MODAL */}
            <Dialog open={showAddUserModal} onOpenChange={setShowAddUserModal}>
              <DialogContent className="rounded-3xl sm:max-w-md">
                <DialogHeader>
                  <DialogTitle className="text-lg font-bold">Invite a user</DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground">Sends an invitation to the email address. The recipient must verify their account.</DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  <div className="space-y-1"><Label className="text-xs font-semibold">Email</Label><Input value={newUserEmail} onChange={e => setNewUserEmail(e.target.value)} placeholder="user@example.com" className="rounded-xl text-xs" /></div>
                  <div className="space-y-1"><Label className="text-xs font-semibold">Role</Label>
                    <Select value={newUserRole} onValueChange={setNewUserRole}><SelectTrigger className="rounded-xl text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent className="rounded-xl">{(isOwner ? ["admin","manager","editor","student"] : ["manager","editor","student"]).map(r => <SelectItem key={r} value={r} className="text-xs">{r}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                </div>
                <DialogFooter className="gap-2">
                  <Button variant="outline" onClick={() => setShowAddUserModal(false)} className="rounded-full text-xs">Cancel</Button>
                  <Button onClick={handleCreateUser} disabled={!!userAction} className="rounded-full text-xs">Send invitation</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </section>
        )}

        {/* ━━━ TAB: COLLEGES ━━━ */}
        {activeTab === "colleges" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Colleges Registry</h2><p className="text-xs text-muted-foreground">Loaded registry • {colleges.length} records</p></div>
              <Button size="sm" variant="outline" onClick={() => downloadCSV(colleges.map(c => ({ id: c.id, name: c.name, location: c.location, courses: c.courses.join(";"), description: c.description, cutoffs: c.cutoffs })), "colleges")} className="rounded-full text-xs gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</Button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-5 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-2"><Building2 className="h-4 w-4 text-primary" /> {editingCollegeId ? "Edit College" : "Add College"}</h3>
                <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={collegeName} onChange={e => setCollegeName(e.target.value)} placeholder="IIT Bombay" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Location</Label><Input value={collegeLocation} onChange={e => setCollegeLocation(e.target.value)} placeholder="Mumbai, Maharashtra" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Courses (comma-sep)</Label><Input value={collegeCourses} onChange={e => setCollegeCourses(e.target.value)} placeholder="B.Tech CS, M.Tech AI" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Description</Label><Textarea value={collegeDesc} onChange={e => setCollegeDesc(e.target.value)} placeholder="About the college..." className="rounded-xl text-xs min-h-[60px]" /></div>
                <div className="space-y-1"><Label className="text-xs">Cutoff Info</Label><Input value={collegeCutoffs} onChange={e => setCollegeCutoffs(e.target.value)} placeholder="JEE rank 1-500" className="rounded-xl text-xs" /></div>
                <div className="flex gap-2 pt-1">
                  {editingCollegeId && <Button variant="outline" onClick={() => { setEditingCollegeId(null); setCollegeName(""); setCollegeLocation(""); setCollegeCourses(""); setCollegeDesc(""); setCollegeCutoffs(""); }} className="rounded-full text-xs flex-1">Cancel</Button>}
                  <Button onClick={handleSaveCollege} className="rounded-full text-xs flex-1">{editingCollegeId ? "Update" : "Create"}</Button>
                </div>
              </Card>
              <div className="lg:col-span-2 space-y-2">
                {colleges.map(c => (
                  <Card key={c.id} className="rounded-xl border border-border/40 bg-card/60 p-3 flex items-start justify-between gap-3">
                    <div>
                      <h4 className="font-bold text-sm">{c.name}</h4>
                      <p className="text-xs text-muted-foreground">{c.location}</p>
                      {c.description && <p className="text-[11px] text-muted-foreground mt-1">{c.description}</p>}
                      {c.cutoffs && <p className="text-[11px] text-primary mt-0.5">Cutoffs: {c.cutoffs}</p>}
                      <div className="flex flex-wrap gap-1 mt-1.5">{c.courses.map(co => <Badge key={co} variant="secondary" className="text-[10px]">{co}</Badge>)}</div>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => { setEditingCollegeId(c.id); setCollegeName(c.name); setCollegeLocation(c.location); setCollegeCourses(c.courses.join(", ")); setCollegeDesc(c.description || ""); setCollegeCutoffs(c.cutoffs || ""); }} className="h-7 rounded-full"><Edit3 className="h-3.5 w-3.5" /></Button>
                      <Button size="sm" variant="ghost" onClick={() => handleDeleteCollege(c.id, c.name)} className="h-7 rounded-full text-red-500 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  </Card>
                ))}
                {colleges.length === 0 && <p className="text-xs text-muted-foreground text-center py-8">No colleges. Add one above.</p>}
              </div>
            </div>
          </div>
        )}

        {/* ━━━ TAB: SCHOOLS ━━━ */}
        {activeTab === "schools" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Schools Registry</h2><p className="text-xs text-muted-foreground">Loaded registry • {schools.length} records</p></div>
              <Button size="sm" variant="outline" onClick={() => downloadCSV(schools.map(s => ({ id: s.id, name: s.name, location: s.location, board: s.board, description: s.description, grade_11_cutoff: s.grade_11_cutoff })), "schools")} className="rounded-full text-xs gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</Button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-5 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-2"><School className="h-4 w-4 text-primary" /> {editingSchoolId ? "Edit School" : "Add School"}</h3>
                <div className="space-y-1"><Label className="text-xs">Name</Label><Input value={schoolName} onChange={e => setSchoolName(e.target.value)} placeholder="Delhi Public School" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Location</Label><Input value={schoolLocation} onChange={e => setSchoolLocation(e.target.value)} placeholder="New Delhi" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Board</Label><Input value={schoolBoard} onChange={e => setSchoolBoard(e.target.value)} placeholder="CBSE / ICSE / State" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Description</Label><Textarea value={schoolDesc} onChange={e => setSchoolDesc(e.target.value)} placeholder="About the school..." className="rounded-xl text-xs min-h-[60px]" /></div>
                <div className="space-y-1"><Label className="text-xs">Grade 11 Cutoff %</Label><Input value={schoolCutoff} onChange={e => setSchoolCutoff(e.target.value)} placeholder="92" type="number" className="rounded-xl text-xs" /></div>
                <div className="flex gap-2 pt-1">
                  {editingSchoolId && <Button variant="outline" onClick={() => { setEditingSchoolId(null); setSchoolName(""); setSchoolLocation(""); setSchoolBoard(""); setSchoolDesc(""); setSchoolCutoff(""); }} className="rounded-full text-xs flex-1">Cancel</Button>}
                  <Button onClick={handleSaveSchool} className="rounded-full text-xs flex-1">{editingSchoolId ? "Update" : "Create"}</Button>
                </div>
              </Card>
              <div className="lg:col-span-2 space-y-2">
                {schools.map(s => (
                  <Card key={s.id} className="rounded-xl border border-border/40 bg-card/60 p-3 flex items-start justify-between gap-3">
                    <div>
                      <h4 className="font-bold text-sm">{s.name}</h4>
                      <p className="text-xs text-muted-foreground">{s.location}</p>
                      {s.description && <p className="text-[11px] text-muted-foreground mt-1">{s.description}</p>}
                      <div className="flex gap-2 mt-1.5">
                        <Badge variant="outline" className="text-[10px] bg-primary/5 text-primary border-primary/20">{s.board}</Badge>
                        {s.grade_11_cutoff && <Badge variant="outline" className="text-[10px]">Cutoff: {s.grade_11_cutoff}%</Badge>}
                      </div>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button size="sm" variant="outline" onClick={() => { setEditingSchoolId(s.id); setSchoolName(s.name); setSchoolLocation(s.location); setSchoolBoard(s.board || ""); setSchoolDesc(s.description || ""); setSchoolCutoff(s.grade_11_cutoff?.toString() || ""); }} className="h-7 rounded-full"><Edit3 className="h-3.5 w-3.5" /></Button>
                      <Button size="sm" variant="ghost" onClick={() => handleDeleteSchool(s.id, s.name)} className="h-7 rounded-full text-red-500 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  </Card>
                ))}
                {schools.length === 0 && <p className="text-xs text-muted-foreground text-center py-8">No schools. Add one above.</p>}
              </div>
            </div>
          </div>
        )}

        {/* ━━━ TAB: CAREERS ━━━ */}
        {activeTab === "careers" && (
          <div className="space-y-4">
            <h2 className="text-2xl font-bold">Careers Catalog</h2>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-5 space-y-3">
                <h3 className="text-sm font-bold flex items-center gap-2"><Briefcase className="h-4 w-4 text-primary" /> {editingCareerId ? "Edit Career" : "Add Career"}</h3>
                <div className="space-y-1"><Label className="text-xs">Title</Label><Input value={careerTitle} onChange={e => setCareerTitle(e.target.value)} placeholder="Robotics Engineer" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Domain</Label><Input value={careerCategory} onChange={e => setCareerCategory(e.target.value)} placeholder="Engineering" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Entry Salary</Label><Input value={careerSalary} onChange={e => setCareerSalary(e.target.value)} placeholder="₹10-28 LPA" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Required Education</Label><Input value={careerEducation} onChange={e => setCareerEducation(e.target.value)} placeholder="Bachelor degree / diploma / qualification" className="rounded-xl text-xs" /></div>
                <div className="space-y-1"><Label className="text-xs">Demand</Label>
                  <Select value={careerDemand} onValueChange={setCareerDemand}><SelectTrigger className="rounded-xl text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">{["High","Moderate","Low"].map(d => <SelectItem key={d} value={d} className="text-xs">{d}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="flex gap-2">
                  {editingCareerId && <Button variant="outline" onClick={() => { setEditingCareerId(null); setCareerTitle(""); setCareerCategory(""); setCareerSalary(""); setCareerDemand("High"); }} className="w-full rounded-full text-xs">Cancel</Button>}
                  <Button onClick={handleSaveCareer} className="w-full rounded-full text-xs">{editingCareerId ? "Update" : "Create"}</Button>
                </div>
              </Card>
              <div className="lg:col-span-2">
                <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
                  <Table>
                    <TableHeader><TableRow className="border-b border-border/40">
                      <TableHead className="text-xs">Title</TableHead><TableHead className="text-xs">Domain</TableHead><TableHead className="text-xs">Salary</TableHead><TableHead className="text-xs">Demand</TableHead><TableHead className="text-xs text-right">Actions</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>{careers.map(c => (
                      <TableRow key={c.id} className="border-b border-border/20">
                        <TableCell className="text-xs font-bold">{c.title}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{c.category}</TableCell>
                        <TableCell className="text-xs font-mono text-primary">{c.salary}</TableCell>
                        <TableCell><Badge variant={c.demand === "High" ? "default" : "secondary"} className="text-[10px]">{c.demand}</Badge></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="outline" onClick={() => {
                              setEditingCareerId(c.id);
                              setCareerTitle(c.title);
                              setCareerCategory(c.category);
                              setCareerSalary(c.salary || "");
                              setCareerEducation(c.education || "");
                              setCareerDemand(c.demand || "High");
                            }} className="h-7 rounded-full"><Edit3 className="h-3.5 w-3.5" /></Button>
                            <Button size="sm" variant="ghost" onClick={() => handleDeleteCareer(c.id, c.title)} className="h-7 rounded-full text-red-500 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /></Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}</TableBody>
                  </Table>
                </Card>
              </div>
            </div>
          </div>
        )}

        {/* ━━━ TAB: ASSESSMENTS ━━━ */}
        {activeTab === "assessments" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Assessment Analytics</h2><p className="text-xs text-muted-foreground">Most recent • {careerHistory.length} records</p></div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={fetchCareerHistory} className="rounded-full text-xs gap-1.5"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
                <Button size="sm" variant="outline" onClick={() => downloadCSV(careerHistory.map(h => ({ id: h.id, user: getUserName(h.user_id), education_level: h.education_level, top_recommendation: h.top_recommendation, top_match_percent: h.top_match_percent, created_at: h.created_at })), "assessments")} className="rounded-full text-xs gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</Button>
              </div>
            </div>
            {/* Stats */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-4"><TrendingUp className="h-5 w-5 text-purple-500 mb-1" /><p className="text-2xl font-extrabold">{careerHistory.length}</p><p className="text-[11px] text-muted-foreground">Total Assessments</p></Card>
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-4"><Award className="h-5 w-5 text-amber-500 mb-1" /><p className="text-2xl font-extrabold">{careerHistory.length ? Math.round(careerHistory.reduce((s, h) => s + (h.top_match_percent || 0), 0) / careerHistory.length) : 0}%</p><p className="text-[11px] text-muted-foreground">Avg Match %</p></Card>
              <Card className="rounded-2xl border border-border/40 bg-card/80 p-4"><BarChart3 className="h-5 w-5 text-emerald-500 mb-1" /><p className="text-2xl font-extrabold">{new Set(careerHistory.map(h => h.user_id)).size}</p><p className="text-[11px] text-muted-foreground">Unique Users</p></Card>
            </div>
            <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
              <Table>
                <TableHeader><TableRow className="border-b border-border/40">
                  <TableHead className="text-xs">User ID</TableHead><TableHead className="text-xs">Education</TableHead><TableHead className="text-xs">Top Recommendation</TableHead><TableHead className="text-xs">Match %</TableHead><TableHead className="text-xs">Date</TableHead><TableHead className="text-xs text-right">Access</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {careerHistory.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center py-8 text-xs text-muted-foreground">No assessments yet.</TableCell></TableRow> :
                  careerHistory.slice(0, 50).map(h => (
                    <TableRow key={h.id} className="border-b border-border/20">
                      <TableCell className="text-xs font-medium">{getUserName(h.user_id)}</TableCell>
                      <TableCell className="text-xs">{h.education_level}</TableCell>
                      <TableCell className="text-xs font-semibold">{h.top_recommendation || "—"}</TableCell>
                      <TableCell><Badge variant="secondary" className="text-[10px]">{h.top_match_percent ?? 0}%</Badge></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{new Date(h.created_at).toLocaleDateString()}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">Private</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}

        {/* ━━━ TAB: SHARED RESULTS ━━━ */}
        {activeTab === "shared" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Shared Results</h2><p className="text-xs text-muted-foreground">Most recent • {sharedResults.length} records</p></div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={fetchSharedResults} className="rounded-full text-xs gap-1.5"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
                <Button size="sm" variant="outline" onClick={() => downloadCSV(sharedResults.map(r => ({ id: r.id, slug: r.slug, user: getUserName(r.user_id), display_name: r.display_name, education_level: r.education_level, top_recommendation: r.top_recommendation, top_match_percent: r.top_match_percent, created_at: r.created_at })), "shared_results")} className="rounded-full text-xs gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</Button>
              </div>
            </div>
            <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
              <Table>
                <TableHeader><TableRow className="border-b border-border/40">
                  <TableHead className="text-xs">Slug</TableHead><TableHead className="text-xs">Display Name</TableHead><TableHead className="text-xs">Education</TableHead><TableHead className="text-xs">Top Match</TableHead><TableHead className="text-xs">Date</TableHead><TableHead className="text-xs text-right">Actions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {sharedResults.length === 0 ? <TableRow><TableCell colSpan={6} className="text-center py-8 text-xs text-muted-foreground">No shared results yet.</TableCell></TableRow> :
                  sharedResults.slice(0, 50).map(r => (
                    <TableRow key={r.id} className="border-b border-border/20">
                      <TableCell className="text-xs font-mono text-primary cursor-pointer" onClick={() => navigator.clipboard.writeText(`${window.location.origin}/r/${r.slug}`).then(() => toast({ title: "URL Copied!" }))}>/r/{r.slug}</TableCell>
                      <TableCell className="text-xs">{r.display_name || "—"}</TableCell>
                      <TableCell className="text-xs">{r.education_level}</TableCell>
                      <TableCell><Badge variant="secondary" className="text-[10px]">{r.top_match_percent ?? 0}%</Badge></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleDateString()}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">Owner managed</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}

        {/* ━━━ TAB: ACTIVITY LOGS ━━━ */}
        {activeTab === "logs" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Activity & Audit Logs</h2><p className="text-xs text-muted-foreground">Most recent • {activityLogs.length} activity + {auditLogs.length} audit entries</p></div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => { fetchActivityLogs(); fetchAuditLogs(); }} className="rounded-full text-xs gap-1.5"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
                <Button size="sm" variant="outline" onClick={() => downloadCSV([...activityLogs.map(l => ({ type: "activity", id: l.id, user: getUserName(l.user_id), action: l.action, details: JSON.stringify(l.details), created_at: l.created_at })), ...auditLogs.map(l => ({ type: "audit", id: l.id, user: getUserName(l.user_id), action: l.action, details: "", created_at: l.created_at }))], "logs")} className="rounded-full text-xs gap-1.5"><Download className="h-3.5 w-3.5" /> CSV</Button>
              </div>
            </div>
            <div className="relative max-w-md">
              <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={searchLogs} onChange={e => setSearchLogs(e.target.value)} placeholder="Filter by action..." className="pl-9 text-xs rounded-full" />
            </div>

            {/* Activity Logs */}
            <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
              <div className="p-3 border-b border-border/40"><h3 className="text-sm font-bold flex items-center gap-2"><Activity className="h-4 w-4 text-cyan-500" /> User Activity Log ({activityLogs.length})</h3></div>
              <Table>
                <TableHeader><TableRow><TableHead className="text-xs">Action</TableHead><TableHead className="text-xs">User</TableHead><TableHead className="text-xs">Details</TableHead><TableHead className="text-xs">Time</TableHead><TableHead className="text-xs text-right">Del</TableHead></TableRow></TableHeader>
                <TableBody>
                  {activityLogs.filter(l => l.action.toLowerCase().includes(searchLogs.toLowerCase())).length === 0 ? <TableRow><TableCell colSpan={5} className="text-center py-6 text-xs text-muted-foreground">No activity logs.</TableCell></TableRow> :
                  activityLogs.filter(l => l.action.toLowerCase().includes(searchLogs.toLowerCase())).slice(0, 50).map(l => (
                    <TableRow key={l.id} className="border-b border-border/20">
                      <TableCell className="text-xs font-semibold">{l.action}</TableCell>
                      <TableCell className="text-xs font-medium">{getUserName(l.user_id)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate">{l.details ? JSON.stringify(l.details).slice(0, 60) : "—"}</TableCell>
                      <TableCell className="text-[10px] text-muted-foreground">{new Date(l.created_at).toLocaleString()}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">Protected</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            {/* Audit Logs */}
            <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
              <div className="p-3 border-b border-border/40"><h3 className="text-sm font-bold flex items-center gap-2"><FileText className="h-4 w-4 text-amber-500" /> Audit Log ({auditLogs.length})</h3></div>
              <Table>
                <TableHeader><TableRow><TableHead className="text-xs">Action</TableHead><TableHead className="text-xs">Actor</TableHead><TableHead className="text-xs">Target</TableHead><TableHead className="text-xs">Time</TableHead><TableHead className="text-xs text-right">Del</TableHead></TableRow></TableHeader>
                <TableBody>
                  {auditLogs.length === 0 ? <TableRow><TableCell colSpan={5} className="text-center py-6 text-xs text-muted-foreground">No audit logs.</TableCell></TableRow> :
                  auditLogs.slice(0, 50).map(l => (
                    <TableRow key={l.id} className="border-b border-border/20">
                      <TableCell className="text-xs font-semibold">{l.action}</TableCell>
                      <TableCell className="text-xs font-medium">{getUserName(l.user_id)}</TableCell>
                      <TableCell className="text-xs font-medium">{l.target_user_id ? getUserName(l.target_user_id) : "—"}</TableCell>
                      <TableCell className="text-[10px] text-muted-foreground">{new Date(l.created_at).toLocaleString()}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">Immutable</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}

        {/* ━━━ TAB: PERMISSIONS ━━━ */}
        {activeTab === "permissions" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div><h2 className="text-2xl font-bold">Role Permissions</h2><p className="text-xs text-muted-foreground">role_permissions • CRUD • {rolePermissions.length} mappings</p></div>
              <Button size="sm" variant="outline" onClick={fetchRolePermissions} className="rounded-full text-xs gap-1.5"><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
            </div>

            {/* Add Permission Form */}
            <Card className="rounded-2xl border border-border/40 bg-card/80 p-5 space-y-3 max-w-xl">
              <h3 className="text-sm font-bold flex items-center gap-2"><Lock className="h-4 w-4 text-primary" /> Grant Permission</h3>
              <div className="flex gap-2 items-end">
                <div className="flex-1 space-y-1"><Label className="text-xs">Role</Label>
                  <Select value={newPermRole} onValueChange={setNewPermRole}><SelectTrigger className="rounded-xl text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">{["admin","user","editor","manager","owner"].map(r => <SelectItem key={r} value={r} className="text-xs">{r}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="flex-1 space-y-1"><Label className="text-xs">Permission</Label>
                  <Select value={newPermission} onValueChange={setNewPermission}><SelectTrigger className="rounded-xl text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl">{["view_all","edit_careers","edit_colleges","edit_schools","edit_pathways","edit_quiz","view_users","manage_users","manage_roles","manage_permissions","view_audit_logs","export_data"].map(p => <SelectItem key={p} value={p} className="text-xs">{p}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <Button onClick={handleAddPermission} className="rounded-full text-xs">Grant</Button>
              </div>
            </Card>

            {/* Permissions Table */}
            <Card className="rounded-2xl border border-border/40 bg-card/80 overflow-hidden">
              <Table>
                <TableHeader><TableRow className="border-b border-border/40">
                  <TableHead className="text-xs">Role</TableHead><TableHead className="text-xs">Permission</TableHead><TableHead className="text-xs">Granted</TableHead><TableHead className="text-xs text-right">Revoke</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rolePermissions.length === 0 ? <TableRow><TableCell colSpan={4} className="text-center py-8 text-xs text-muted-foreground">No permission mappings.</TableCell></TableRow> :
                  rolePermissions.map(rp => (
                    <TableRow key={rp.id} className="border-b border-border/20">
                      <TableCell><Badge variant="outline" className="text-xs">{rp.role}</Badge></TableCell>
                      <TableCell className="text-xs font-mono">{rp.permission}</TableCell>
                      <TableCell className="text-[10px] text-muted-foreground">{rp.created_at ? new Date(rp.created_at).toLocaleDateString() : "—"}</TableCell>
                      <TableCell className="text-right"><Button size="sm" variant="ghost" onClick={() => handleDeletePermission(rp.id)} className="h-7 rounded-full text-red-500 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /></Button></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          </div>
        )}

        {/* ━━━ TAB: DATA EXPORT ━━━ */}
        {activeTab === "export" && (
          <div className="space-y-4">
            <h2 className="text-2xl font-bold">Data Export Center</h2>
            <p className="text-xs text-muted-foreground">Download the currently loaded records as CSV. User exports include the selected directory page; activity and assessments are bounded snapshots, not complete database backups.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {[
                { label: "Users Directory (loaded page)", count: users.length, icon: Users, color: "text-blue-500", fn: () => downloadCSV(directoryCSV(users), "users_page_"+userPage) },
                { label: "Colleges Registry", count: colleges.length, icon: Building2, color: "text-emerald-500", fn: () => downloadCSV(colleges.map(c => ({ id: c.id, name: c.name, location: c.location, courses: c.courses.join(";"), description: c.description, cutoffs: c.cutoffs })), "colleges") },
                { label: "Schools Registry", count: schools.length, icon: School, color: "text-amber-500", fn: () => downloadCSV(schools.map(s => ({ id: s.id, name: s.name, location: s.location, board: s.board, description: s.description, grade_11_cutoff: s.grade_11_cutoff })), "schools") },
                { label: "Assessment History", count: careerHistory.length, icon: ClipboardList, color: "text-purple-500", fn: () => downloadCSV(careerHistory.map(h => ({ id: h.id, user: getUserName(h.user_id), education_level: h.education_level, top_recommendation: h.top_recommendation, top_match_percent: h.top_match_percent, created_at: h.created_at })), "assessments") },
                { label: "Shared Results", count: sharedResults.length, icon: Share2, color: "text-pink-500", fn: () => downloadCSV(sharedResults.map(r => ({ id: r.id, slug: r.slug, display_name: r.display_name, education_level: r.education_level, top_recommendation: r.top_recommendation, top_match_percent: r.top_match_percent, created_at: r.created_at })), "shared_results") },
                { label: "Activity & Audit Logs", count: activityLogs.length + auditLogs.length, icon: Activity, color: "text-cyan-500", fn: () => downloadCSV([...activityLogs.map(l => ({ type: "activity", id: l.id, user: getUserName(l.user_id), action: l.action, created_at: l.created_at })), ...auditLogs.map(l => ({ type: "audit", id: l.id, user: getUserName(l.user_id || ""), action: l.action, created_at: l.created_at }))], "all_logs") },
              ].map(item => (
                <Card key={item.label} className="rounded-2xl border border-border/40 bg-card/80 p-5 space-y-3">
                  <div className="flex items-center gap-3">
                    <item.icon className={`h-6 w-6 ${item.color}`} />
                    <div>
                      <p className="text-sm font-bold">{item.label}</p>
                      <p className="text-[11px] text-muted-foreground">{item.count} loaded records</p>
                    </div>
                  </div>
                  <Button onClick={item.fn} variant="outline" className="w-full rounded-full text-xs gap-1.5">
                    <Download className="h-4 w-4" /> Export as CSV
                  </Button>
                </Card>
              ))}
            </div>
          </div>
        )}

        </section>
      </main>
    </div>
  );
};

export default Admin;

