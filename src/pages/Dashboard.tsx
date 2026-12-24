import { ResumeMarksDraft } from "@/components/ResumeMarksDraft";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { User } from "@supabase/supabase-js";
import { Bookmark, Clock, ArrowRight, Play, Trash2 } from "lucide-react";
import { motion } from "framer-motion";

import { supabase } from "@/integrations/supabase/client";
import { SEO } from "@/components/SEO";
import { useSetCurves } from "@/components/CurvesContext";
import { Button } from "@/components/ui/button";
import { useSavedCareers } from "@/hooks/useSavedCareers";

interface CareerHistory {
  id: string;
  created_at: string;
  education_level: string;
  top_recommendation: string | null;
  top_match_percent: number | null;
}

const smoothSpring = { type: "tween", duration: 0.4, ease: "easeOut" };

export default function Dashboard() {
  const navigate = useNavigate();
  const setCurves = useSetCurves();
  const { savedCareers, removeSavedCareer } = useSavedCareers();
  
  const [, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [recentAssessments, setRecentAssessments] = useState<CareerHistory[]>([]);
  const [displayName, setDisplayName] = useState("");

  useEffect(() => {
    setCurves([
      { d: "M -100 200 C 100 150, 300 250, 500 200 S 800 150, 1100 200", strokeOpacity: 0.15, strokeWidth: 4 },
      { d: "M -100 200 C 100 150, 300 250, 500 200 S 800 150, 1100 200", strokeOpacity: 0.4, strokeWidth: 1.5 },
    ]);
    return () => setCurves([]);
  }, [setCurves]);

  useEffect(() => {
    const fetchDashboardData = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) {
        navigate("/auth");
        return;
      }
      setUser(session.user);

      // Fetch Profile for Name
      const { data: profileData } = await supabase
        .from("user_profiles")
        .select("display_name")
        .eq("id", session.user.id)
        .single();
      
      setDisplayName((profileData as any)?.display_name || session.user.email?.split("@")[0] || "Student");

      // Fetch Recent Assessments
      const { data: historyData } = await supabase
        .from("career_history")
        .select("id, created_at, education_level, top_recommendation, top_match_percent")
        .eq("user_id", session.user.id)
        .order("created_at", { ascending: false })
        .limit(3);

      if (historyData) {
        setRecentAssessments(historyData as CareerHistory[]);
      }

      setLoading(false);
    };

    fetchDashboardData();
  }, [navigate]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[color:var(--z-canvas)]">
        <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const formatLevel = (lvl: string) => {
    if (lvl === "after-10th") return "Class 10";
    if (lvl === "after-12th") return "Class 12";
    return lvl;
  };

  return (
    <div className="min-h-screen relative overflow-hidden bg-[color:var(--z-canvas)] text-[color:var(--z-ink)] pt-24 pb-20">
      <SEO title="Dashboard" description="Your Zertainity dashboard." canonical="/dashboard" noindex />
      
      <div className="max-w-[1080px] mx-auto px-6 relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={smoothSpring}
          className="mb-12"
        >
          <span className="text-[12px] font-medium tracking-[0.1em] uppercase text-[color:var(--z-primary)] mb-2 block">
            Welcome back
          </span>
          <h1 className="font-serif text-[36px] sm:text-[42px] font-light tracking-tight">
            Hello, {displayName}
          </h1>
        </motion.div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Main Content Area */}
          <div className="lg:col-span-2 space-y-8">
            
        <ResumeMarksDraft />
            {/* Action Banner */}
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...smoothSpring, delay: 0.1 }}
              className="bg-primary/10 backdrop-blur-md border border-[color:var(--z-primary)]/20 rounded-2xl p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6"
            >
              <div>
                <h3 className="text-xl font-medium mb-2">Ready for clarity?</h3>
                <p className="text-[15px] font-light text-[color:var(--z-ink-muted)] max-w-[340px]">
                  Take a new assessment to remap your skills and interests against live career tracks.
                </p>
              </div>
              <Button 
                onClick={() => navigate("/education-level")}
                className="rounded-full px-6 py-6 h-auto whitespace-nowrap bg-[color:var(--z-primary)] hover:bg-[color:var(--z-primary)]/90 text-[color:var(--z-primary-fg)]"
              >
                <Play className="w-4 h-4 mr-2 fill-current" />
                Start Assessment
              </Button>
            </motion.div>

            {recentAssessments.length > 0 && <div className="rounded-xl border border-border bg-card p-5">
              <h2 className="text-lg font-semibold">Your next steps</h2>
              <p className="text-sm text-muted-foreground mt-1">Revisit the personalised roadmap from your latest assessment.</p>
              <Button className="mt-3" variant="outline" onClick={() => navigate("/my-roadmap")}>Open my roadmap <ArrowRight className="ml-2 h-4 w-4" /></Button>
            </div>}
            <section className="rounded-xl border border-border bg-card p-5">
              <h2 className="text-lg font-semibold">Try before you choose</h2>
              <p className="text-sm text-muted-foreground mt-1">Explore a career by completing a short practice project. No AI credits or personal information needed.</p>
              <Button className="mt-3" variant="outline" onClick={() => navigate("/careers?trials=1")}>Explore career trials <ArrowRight className="ml-2 h-4 w-4" /></Button>
            </section>
            {/* Saved Careers */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...smoothSpring, delay: 0.2 }}
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-[20px] font-medium flex items-center gap-2">
                  <Bookmark className="w-5 h-5 text-[color:var(--z-primary)]" />
                  Saved Careers
                </h2>
                <Button variant="ghost" size="sm" onClick={() => navigate("/careers")} className="text-xs">
                  Browse All <ArrowRight className="w-3 h-3 ml-1" />
                </Button>
              </div>

              {savedCareers.length === 0 ? (
                <div className="glassmorphic-card-light dark:glassmorphic-card rounded-xl p-8 text-center border-dashed">
                  <Bookmark className="w-8 h-8 mx-auto mb-3 text-muted-foreground/30" />
                  <p className="text-[15px] font-light text-[color:var(--z-ink-muted)]">
                    You haven't saved any careers yet.<br/>
                    Browse the career catalog or take an assessment to bookmark roles you're interested in.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {savedCareers.map((saved) => (
                    <div 
                      key={saved.id || saved.slug}
                      className="group glassmorphic-card-light dark:glassmorphic-card rounded-xl p-5 hover:border-[color:var(--z-primary)]/40 transition-all flex flex-col justify-between"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[10px] font-medium uppercase tracking-wider text-[color:var(--z-primary)]">
                            {saved.category || "Career Path"}
                          </span>
                          <h4 className="text-[16px] font-medium mt-0.5 text-foreground group-hover:text-[color:var(--z-primary)] transition-colors">
                            {saved.title}
                          </h4>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeSavedCareer(saved.slug || saved.title);
                          }}
                          aria-label="Remove saved career"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>

                      <div className="mt-4 pt-3 border-t border-border/40 flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground">
                          Saved {new Date(saved.saved_at).toLocaleDateString()}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2.5 text-xs text-primary hover:text-primary gap-1 font-medium"
                          onClick={() => navigate(`/careers/${saved.slug}`)}
                        >
                          Roadmap <ArrowRight className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>

          </div>

          {/* Sidebar Area */}
          <motion.div 
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ ...smoothSpring, delay: 0.3 }}
            className="space-y-8"
          >
            {/* Recent Assessments */}
            <div>
              <h2 className="text-[18px] font-medium flex items-center gap-2 mb-5">
                <Clock className="w-4 h-4 text-[color:var(--z-primary)]" />
                Recent Activity
              </h2>

              {recentAssessments.length === 0 ? (
                <div className="p-6 rounded-xl border border-[color:var(--z-border)]/50 bg-background/60 backdrop-blur-sm text-center">
                  <p className="text-[14px] font-light text-[color:var(--z-ink-muted)]">
                    No assessments taken yet.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {recentAssessments.map((hist) => (
                    <div 
                      key={hist.id} 
                      onClick={() => navigate("/settings?section=history")} 
                      className="p-4 rounded-xl border border-[color:var(--z-border)]/50 bg-background/60 backdrop-blur-sm hover:bg-[color:var(--z-surface-muted)] cursor-pointer transition-colors"
                    >
                      <div className="flex justify-between items-start mb-2">
                        <span className="text-[12px] font-medium px-2 py-0.5 rounded-full bg-[color:var(--z-canvas)]">
                          {formatLevel(hist.education_level)}
                        </span>
                        <span className="text-[11px] text-[color:var(--z-ink-muted)]">
                          {new Date(hist.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-[color:var(--z-ink-muted)]">Top Match</div>
                        <div className="text-[15px] font-medium text-[color:var(--z-ink)] flex items-center gap-2 mt-0.5">
                          {hist.top_recommendation || "Pending"}
                          {hist.top_match_percent != null && (
                            <span className="text-[13px] text-[color:var(--z-primary)]">
                              ({hist.top_match_percent}%)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  <button 
                    onClick={() => navigate("/settings?section=history")}
                    className="w-full text-center py-2 text-[13px] text-[color:var(--z-ink-muted)] hover:text-[color:var(--z-primary)] transition-colors flex items-center justify-center gap-1"
                  >
                    View all history in Settings <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

          </motion.div>

        </div>
      </div>
    </div>
  );
}

