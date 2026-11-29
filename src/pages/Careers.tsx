



import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { GraduationCap, ArrowLeft, Search, Briefcase, Bookmark, GitCompare } from "lucide-react";
import { motion } from "framer-motion";

import CurvedCard from "@/components/CurvedCard";
import { useSetCurves } from "@/components/CurvesContext";
import DecorativeCurves from "@/components/DecorativeCurves";
import { SEO } from "@/components/SEO";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { COMPREHENSIVE_CAREERS } from "@/data/careersCatalog";
import { hasCareerRoleDetail, getCareerSlugForListName } from "@/data/careerRoleDetails";
import { useSavedCareers } from "@/hooks/useSavedCareers";
import { cn } from "@/lib/utils";

const Careers = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || searchParams.get("search") || "");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const { isSaved, toggleSaveCareer } = useSavedCareers();

  const categories = ["All", ...Array.from(new Set(COMPREHENSIVE_CAREERS.map(c => c.category)))];

  const setCurves = useSetCurves();
  useEffect(() => {
    setCurves([
      { d: "M -170 520 C 40 460, 220 420, 420 460 S 700 540, 980 480", strokeOpacity: 0.18, strokeWidth: 4 },
      { d: "M -170 520 C 40 460, 220 420, 420 460 S 700 540, 980 480", strokeOpacity: 0.44, strokeWidth: 1.3 },
    ]);
    return () => setCurves([]);
  }, [setCurves]);

  const filteredCareers = COMPREHENSIVE_CAREERS.filter(career => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch = !q ||
      career.name.toLowerCase().includes(q) ||
      career.category.toLowerCase().includes(q) ||
      career.description.toLowerCase().includes(q);
    const matchesCategory = selectedCategory === "All" || career.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="min-h-screen bg-background relative">
      <DecorativeCurves />
      <SEO
        title="Browse 100+ Careers in India"
        description="Explore 100+ verified career paths for Indian students — engineering, medicine, law, design, government, finance, tech, and more. Each role includes education paths, exam tracks, and demand insights."
        canonical="/careers"
        keywords="careers in India, career list India, engineering careers, medical careers, government jobs, design careers, tech careers India, career options after 12th, career options after graduation"
        breadcrumbs={[
          { name: "Home", path: "/" },
          { name: "Careers", path: "/careers" },
        ]}
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "Careers in India",
          url: "https://www.zertainity.in/careers",
          description:
            "Comprehensive catalogue of careers available to Indian students, including required education, key entrance exams, and demand outlook.",
          inLanguage: "en-IN",
          isPartOf: {
            "@type": "WebSite",
            name: "Zertainity",
            url: "https://www.zertainity.in",
          },
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: COMPREHENSIVE_CAREERS.length,
            itemListElement: COMPREHENSIVE_CAREERS
              .filter((c) => hasCareerRoleDetail(c.name))
              .slice(0, 20)
              .map((c, i) => ({
                "@type": "ListItem",
                position: i + 1,
                name: c.name,
                url: `https://www.zertainity.in/careers/${getCareerSlugForListName(c.name)}`,
              })),
          },
        }}
      />
      <header className="border-b border-border/60 bg-background/95 sticky top-0 z-50 backdrop-blur-xl">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate("/")}>
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div className="flex items-center gap-2">
              <GraduationCap className="h-7 w-7 text-primary" />
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Explore Careers
              </h1>
            </div>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-12 max-w-6xl">
        
        <CurvedCard
          className="mb-8 rounded-3xl border border-border/60 bg-card p-6 sm:p-8 shadow-card"
          curves={[
            { d: "M -140 220 C -10 180, 120 150, 340 190 S 620 260, 900 220", strokeOpacity: 0.12, strokeWidth: 6 },
            { d: "M -140 220 C -10 180, 120 150, 340 190 S 620 260, 900 220", strokeOpacity: 0.42, strokeWidth: 1.2 },
          ]}
        >
          <p className="text-sm font-medium uppercase tracking-wider text-primary mb-3">Career catalogue</p>
          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-3">All career paths in India</h2>
          <p className="text-muted-foreground mb-5 max-w-2xl">
            Discover {COMPREHENSIVE_CAREERS.length}+ career options available and find the perfect path for your future
          </p>
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="max-w-md relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
              <Input
                placeholder="Search careers..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 bg-background"
              />
            </div>
            <Button
              variant="outline"
              className="rounded-full gap-2 text-xs font-semibold border-primary/30 bg-primary/5 hover:bg-primary/10 text-primary"
              onClick={() => navigate("/compare")}
            >
              <GitCompare className="h-4 w-4" />
              Compare Degrees Side-by-Side
            </Button>
          </div>

          {/* Interactive Category Filter Chips */}
          <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-border/40">
            {categories.map((cat) => {
              const count = cat === "All"
                ? COMPREHENSIVE_CAREERS.length
                : COMPREHENSIVE_CAREERS.filter((c) => c.category === cat).length;
              const isSelected = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-200 cursor-pointer flex items-center gap-1.5 active:scale-[0.96]",
                    isSelected
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <span>{cat}</span>
                  <span
                    className={cn(
                      "text-[10px] px-1.5 py-0.5 rounded-full",
                      isSelected
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-background/80 text-muted-foreground"
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </CurvedCard>

        <motion.div 
          className="grid md:grid-cols-2 lg:grid-cols-3 gap-6"
          initial="hidden"
          animate="visible"
          variants={{
            hidden: { opacity: 0 },
            visible: {
              opacity: 1,
              transition: {
                staggerChildren: 0.05
              }
            }
          }}
        >
          {filteredCareers.map((career, index) => {
            return (
            <motion.div 
              key={index}
              variants={{
                hidden: { opacity: 0, y: 20 },
                visible: { opacity: 1, y: 0, transition: { duration: 0.4 } }
              }}
            >
              <Card className="shadow-card border-border/60 transition-colors hover:border-primary/40 h-full flex flex-col">
                <CardHeader>
                  <div className="flex items-start justify-between mb-2">
                    <div className="rounded-xl border border-primary/20 bg-primary/10 p-2">
                      <Briefcase className="h-5 w-5 text-primary" />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Badge variant={career.demand === "Very High" ? "default" : "secondary"} className="rounded-full text-[11px]">
                        {career.demand} Demand
                      </Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={cn(
                          "h-8 w-8 rounded-full transition-colors",
                          isSaved(career.name) ? "text-primary hover:text-primary/80" : "text-muted-foreground hover:text-foreground"
                        )}
                        aria-label={isSaved(career.name) ? "Remove from saved careers" : "Save career"}
                        onClick={(e) => {
                          e.stopPropagation();
                          const slug = getCareerSlugForListName(career.name) || career.name.toLowerCase().replace(/\s+/g, "-");
                          toggleSaveCareer({
                            slug,
                            title: career.name,
                            category: career.category,
                          });
                        }}
                      >
                        <Bookmark className={cn("h-4 w-4", isSaved(career.name) && "fill-current")} />
                      </Button>
                    </div>
                  </div>
                  <CardTitle className="text-lg">{career.name}</CardTitle>
                  <CardDescription>{career.category}</CardDescription>
                </CardHeader>
                <CardContent className="flex-1 flex flex-col justify-end">
                  <div className="space-y-2 mt-auto">
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Education Required:</p>
                      <p className="text-sm font-medium">{career.education}</p>
                    </div>
                    <div className="flex flex-col gap-2 mt-3">
                      {hasCareerRoleDetail(career.name) ? (
                        <div className="flex gap-2 w-full">
                          <Button
                            variant="default"
                            size="sm"
                            className="flex-1 rounded-full text-xs"
                            onClick={() => {
                              const slug = getCareerSlugForListName(career.name);
                              if (slug) navigate(`/careers/${slug}`);
                            }}
                          >
                            In-depth guide
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 rounded-full text-xs"
                            onClick={() => navigate("/pathways", { state: { career: career.name } })}
                          >
                            Path details
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full rounded-full"
                          onClick={() => navigate("/pathways", { state: { career: career.name } })}
                        >
                          Explore career path
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
          })}
        </motion.div>

        {filteredCareers.length === 0 && (
          <div className="text-center py-16 px-4 space-y-3">
            <Briefcase className="h-10 w-10 text-muted-foreground/40 mx-auto" />
            <h3 className="text-lg font-medium text-foreground">No careers match your current filter</h3>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">
              Try searching for a different keyword or reset the category filter to view all 100+ careers.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="rounded-full mt-2"
              onClick={() => {
                setSearchQuery("");
                setSelectedCategory("All");
              }}
            >
              Reset Filters
            </Button>
          </div>
        )}
      </main>
    </div>
  );
};

export default Careers;
