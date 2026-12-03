import React, { useState, useEffect } from 'react';
import { useParams, Link } from '../../lib/router.js';
import { apiFetch } from '../../lib/api.js';
import { AppHeader } from '../../components/AppHeader.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PageFooter } from '../../components/PageLayout.js';
import { Button } from '../../components/ui/button.js';
import { Badge } from '../../components/ui/badge.js';
import { Icon } from '../../components/Icon.js';
import { useTour } from '../../components/WalkthroughTour.js';
import type { HelpCategory, HelpArticle } from '@hudumika/types';
import { SectionLoading } from '../../components/ui/spinner.js';
import './HelpCentre.css';

export function HelpCategoryView() {
  const { categoryKey } = useParams<{ categoryKey: string }>();
  const [category, setCategory] = useState<HelpCategory | null>(null);
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const { startTour } = useTour();

  useEffect(() => {
    if (!categoryKey) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);

    Promise.all([
      apiFetch('/v1/help/categories', { signal: controller.signal }),
      apiFetch(`/v1/help/articles?category=${encodeURIComponent(categoryKey)}`, { signal: controller.signal }),
    ])
      .then(([catRes, artRes]) => {
        if (controller.signal.aborted) return;
        const found = (catRes.categories || []).find((c: HelpCategory) => c.key === categoryKey);
        setCategory(found || null);
        setArticles(artRes.articles || []);
      })
      .catch(() => { if (!controller.signal.aborted) { setError(true); setCategory(null); setArticles([]); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [categoryKey]);

  if (loading) {
    return (
      <div className="app-shell">
        <div className="app-main">
          <AppHeader />
          <div className="help-scroll-body">
            <main className="help-page-layout">
              <SectionLoading label="Loading category guides…" />
              <PageFooter />
            </main>
          </div>
        </div>
      </div>
    );
  }

  const title = category?.title || categoryKey?.replace(/-/g, ' ') || 'Category Guides';

  return (
    <div className="app-shell">
      <div className="app-main">
        <AppHeader />
        <div className="help-scroll-body">
          <main className="help-page-layout">
            <PageHeader
              crumbs={[{ label: 'Help centre', to: '/help' }, title]}
              titlePlain={title}
              subtitle={category?.shortDescription}
              actions={
                <Button asChild variant="outline">
                  <Link to="/help">
                    <Icon name="arrowLeft" size={14} /> All topics
                  </Link>
                </Button>
              }
            />

            <section className="help-article-list">
              {articles.length === 0 ? (
                <div className="help-empty-search">
                  <Icon name="folder" size={36} />
                  <h3>{error ? 'We couldn’t load these guides' : 'No guides in this category yet'}</h3>
                  
                  <Button asChild variant="default">
                    <Link to="/help">Browse topics</Link>
                  </Button>
                </div>
              ) : (
                articles.map((art) => (
                  <div key={art.slug} className="help-article-card">
                    <div className="help-article-main">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        {art.appId && <Badge variant="outline">{art.appId.toUpperCase()}</Badge>}
                        
                      </div>
                      <h3 className="help-article-title">
                        <Link to={`/help/article/${art.slug}`}>{art.title}</Link>
                      </h3>
                      <p className="help-article-summary">{art.summary}</p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {art.tourId && (
                        <Button size="sm" variant="outline"
                          type="button"
                          onClick={() => {
                            if (art.tourId) startTour(art.tourId);
                          }}
                          
                        >
                          Tour
                        </Button>
                      )}
                      <Link to={`/help/article/${art.slug}`} aria-label={`Read ${art.title}`} className="help-article-arrow">
                        <Icon name="arrowRight" size={16} />
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </section>

            <PageFooter />
          </main>
        </div>
      </div>
    </div>
  );
}
