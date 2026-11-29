

import { Helmet } from "react-helmet-async";

interface BreadcrumbItem {
  name: string;
  path: string;
}

interface SEOProps {
  title?: string;
  description?: string;
  canonical?: string;
  ogType?: "website" | "article";
  ogImage?: string;
  twitterHandle?: string;
  keywords?: string;
  noindex?: boolean;
  publishedTime?: string;
  modifiedTime?: string;
  breadcrumbs?: BreadcrumbItem[];
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
}

const SITE_URL = "https://www.zertainity.in";
const SITE_NAME = "Zertainity";
const DEFAULT_OG_IMAGE = `${SITE_URL}/favicon.png`;
const DEFAULT_DESCRIPTION =
  "Zertainity is India's leading free career guidance platform — take a free assessment, map your subjects to streams and exams, and get personalised college and career recommendations.";
const DEFAULT_KEYWORDS =
  "career guidance India, free career assessment, career test for students, after 10th career, after 12th career, stream selection, JEE NEET CUET, college recommendations India, career counselling, Zertainity";

export const SEO = ({
  title,
  description,
  canonical,
  ogType = "website",
  ogImage = DEFAULT_OG_IMAGE,
  twitterHandle = "@zertainity",
  keywords,
  noindex = false,
  publishedTime,
  modifiedTime,
  breadcrumbs,
  jsonLd,
}: SEOProps) => {
  const fullTitle = title ? `${title} | ${SITE_NAME}` : `${SITE_NAME} — Career Guidance for Indian Students`;
  const metaDescription = description || DEFAULT_DESCRIPTION;
  const url = canonical ? `${SITE_URL}${canonical}` : SITE_URL;
  const metaKeywords = keywords || DEFAULT_KEYWORDS;

  // Compose breadcrumb JSON-LD if provided
  const breadcrumbJsonLd = breadcrumbs && breadcrumbs.length > 0
    ? {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: breadcrumbs.map((b, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: b.name,
          item: `${SITE_URL}${b.path}`,
        })),
      }
    : null;

  // Normalize custom JSON-LD into an array
  const customSchemas: Record<string, unknown>[] = jsonLd
    ? Array.isArray(jsonLd)
      ? jsonLd
      : [jsonLd]
    : [];

  const isHome = !canonical || canonical === "/";

  const defaultWebsiteSchema = isHome
    ? {
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: SITE_NAME,
        alternateName: "Zertainity Career Guidance",
        url: SITE_URL,
        description: DEFAULT_DESCRIPTION,
        inLanguage: "en-IN",
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${SITE_URL}/careers?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      }
    : null;

  const defaultOrgSchema = isHome
    ? {
        "@context": "https://schema.org",
        "@type": "EducationalOrganization",
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/logo.svg`,
        image: `${SITE_URL}/favicon.png`,
        description: DEFAULT_DESCRIPTION,
        founder: [
          {
            "@type": "Person",
            name: "Viney Ragesh",
            jobTitle: "Original Idea & Concept",
            url: `${SITE_URL}/about`,
          },
          {
            "@type": "Person",
            name: "Johan Manoj",
            jobTitle: "Development & Implementation",
            url: `${SITE_URL}/about`,
          },
        ],
        areaServed: {
          "@type": "Country",
          name: "India",
        },
      }
    : null;

  return (
    <Helmet>
      {/* Primary */}
      <title>{fullTitle}</title>
      <meta name="title" content={fullTitle} />
      <meta name="description" content={metaDescription} />
      <meta name="keywords" content={metaKeywords} />
      <link rel="canonical" href={url} />

      {/* Robots */}
      {noindex ? (
        <meta name="robots" content="noindex, nofollow" />
      ) : (
        <meta
          name="robots"
          content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
        />
      )}

      {/* Open Graph */}
      <meta property="og:type" content={ogType} />
      <meta property="og:url" content={url} />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={metaDescription} />
      <meta property="og:image" content={ogImage} />
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:locale" content="en_IN" />
      {publishedTime && <meta property="article:published_time" content={publishedTime} />}
      {modifiedTime && <meta property="article:modified_time" content={modifiedTime} />}

      {/* Twitter / X */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:url" content={url} />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={metaDescription} />
      <meta name="twitter:image" content={ogImage} />
      <meta name="twitter:site" content={twitterHandle} />
      <meta name="twitter:creator" content={twitterHandle} />

      {/* Locale & geography (helps regional ranking) */}
      <meta httpEquiv="Content-Language" content="en-IN" />
      <link rel="alternate" hrefLang="en-IN" href={url} />
      <link rel="alternate" hrefLang="x-default" href={url} />

      {/* WebSite Schema (Home) */}
      {defaultWebsiteSchema && (
        <script type="application/ld+json">
          {JSON.stringify(defaultWebsiteSchema)}
        </script>
      )}

      {/* EducationalOrganization Schema (Home) */}
      {defaultOrgSchema && (
        <script type="application/ld+json">
          {JSON.stringify(defaultOrgSchema)}
        </script>
      )}

      {/* Breadcrumbs schema */}
      {breadcrumbJsonLd && (
        <script type="application/ld+json">
          {JSON.stringify(breadcrumbJsonLd)}
        </script>
      )}

      {/* Per-page custom JSON-LD (Article, FAQ, HowTo, etc.) */}
      {customSchemas.map((schema, i) => (
        <script key={i} type="application/ld+json">
          {JSON.stringify(schema)}
        </script>
      ))}
    </Helmet>
  );
};
