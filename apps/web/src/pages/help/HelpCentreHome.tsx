import React, { useState, useEffect } from 'react';
import { Link } from '../../lib/router.js';
import { apiFetch } from '../../lib/api.js';
import { AppHeader } from '../../components/AppHeader.js';
import { PageHeader } from '../../components/PageHeader.js';
import { PageFooter } from '../../components/PageLayout.js';
import { useAuth } from '../../hooks/useAuth.js';
import { Input } from '../../components/ui/input.js';
import { Card } from '../../components/ui/card.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Icon } from '../../components/Icon.js';
import { useTour } from '../../components/WalkthroughTour.js';
import type { HelpCategory, HelpArticle } from '@hudumika/types';
import { SectionLoading } from '../../components/ui/spinner.js';
import './HelpCentre.css';

export function HelpCentreHome() {
  const [categories, setCategories] = useState<HelpCategory[]>([]);
  const [popularArticles, setPopularArticles] = useState<HelpArticle[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<HelpArticle[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const { user } = useAuth();
  const { startTour } = useTour();

  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError(false);
    Promise.all(['/v1/help/categories', '/v1/help/articles'].map(path => apiFetch(path, { signal: controller.signal })))
      .then(([topics, guides]) => {
        if (controller.signal.aborted) return;
        setCategories(topics.categories || []);
        setPopularArticles((guides.articles || []).slice(0, 5));
      })
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  const [searchError, setSearchError] = useState(false);
  useEffect(() => {
    if (!searchQuery.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await apiFetch(`/v1/help/articles?query=${encodeURIComponent(searchQuery.trim())}`, { signal: controller.signal });
        if (!controller.signal.aborted) setSearchResults(result.articles || []);
      } catch {
        if (!controller.signal.aborted) setSearchError(true);
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [searchQuery]);

  function handleSearch(value: string) {
    setSearchQuery(value);
    setSearchError(false);
    setSearchResults([]);
    setIsSearching(!!value.trim());
  }

  return (
    <div className="app-shell">
      <div className="app-main">
        <AppHeader />
        <div className="help-scroll-body">
          <main className="help-page-layout">
            <section className="help-hero">
              <PageHeader crumbs={['Help centre']} titlePlain="Help" titleEm="centre" subtitle="Find a guide, solve a problem, or follow a walkthrough." />
                <div className="help-search-container">
                  <Icon name="search" size={18} className="help-search-icon" />
                  <Input aria-label="Search help articles"
                    type="search"
                    placeholder="Search by topic, app, or issue"
                    value={searchQuery}
                    onChange={e => handleSearch(e.target.value)}
                    className="ps-10 pe-12"
                  />
                  {searchQuery && (
                    <Button size="sm" variant="outline"
                      type="button"
                      onClick={() => handleSearch('')}
                      className="help-search-clear" aria-label="Clear search"
                    >
                      <Icon name="x" size={14} />
                    </Button>
                  )}
                </div>
            </section>

            {/* If Search Active: Show Search Results */}
            {searchQuery.trim().length > 0 ? (
              <section className="help-results-section">
                <div className="help-section-header">
                  <h2>Search results for &ldquo;{searchQuery}&rdquo;</h2>
                  {!isSearching && !searchError && <Badge variant="secondary">{searchResults.length}</Badge>}
                </div>

                {isSearching ? (
                  <SectionLoading label="Searching guides…" />
                ) : searchError ? (<p role="alert">Search is unavailable. Try again in a moment.</p>) : searchResults.length === 0 ? (
                  <div className="help-empty-search">
                    <Icon name="alertCircle" size={32} />
                    <h3>No articles matching &ldquo;{searchQuery}&rdquo;</h3>
                    <p>Try searching by app name, feature, or create a ticket with our support specialists.</p>
                    <Button asChild variant="outline">
                      <Link to="/support/tickets">Contact support</Link>
                    </Button>
                  </div>
                ) : (
                  <div className="help-article-list">
                    {searchResults.map(art => (
                      <Link to={`/help/article/${art.slug}`} key={art.slug} className="help-article-card">
                        <div className="help-article-main">
                          <span className="help-article-category">{art.category.replace(/-/g, ' ')}</span>
                          <h3 className="help-article-title">{art.title}</h3>
                          <p className="help-article-summary">{art.summary}</p>
                        </div>
                        <div className="help-article-arrow">
                          <Icon name="arrowRight" size={16} />
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </section>
            ) : catalogLoading ? <SectionLoading label="Loading guides…" /> : catalogError ? (
              <div className="help-empty-search">
                <h2>{user ? 'Guides could not be loaded' : 'Sign in to browse guides'}</h2>
                {user ? <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button>
                  : <Button asChild><Link to="/?returnTo=%2Fhelp">Sign in</Link></Button>}
              </div>
            ) : (
              <>
                {/* Getting Started Callout Banner */}
                <section className="help-getting-started-banner">
                  <div className="help-banner-icon">
                    <Icon name="compass" size={28} />
                  </div>
                  <div className="help-banner-text">
                    <h3>Set up your workspace</h3>
                    <p>Invite your team and set up your first workflow.</p>
                  </div>
                  <div className="help-banner-actions">
                    <Button asChild variant="default">
                      <Link to="/welcome">Open checklist</Link>
                    </Button>
                  </div>
                </section>

                {/* Categorized Product & Audience Grid (Uber Help style) */}
                <section className="help-categories-section">
                  <div className="help-section-header">
                    <h2>Browse help by category</h2>
                  </div>

                  <div className="help-categories-grid">
                    {categories.map(cat => (
                      <Link to={`/help/category/${cat.key}`} key={cat.key} className="help-cat-card">
                        <div className="help-cat-icon-box">
                          <Icon name={cat.icon as any || 'folder'} size={22} />
                        </div>
                        <div className="help-cat-body">
                          <div className="help-cat-top">
                            <h3 className="help-cat-title">{cat.title}</h3>
                            {cat.badge && <Badge variant="secondary">{cat.badge}</Badge>}
                          </div>
                          <p className="help-cat-desc">{cat.shortDescription}</p>
                        </div>
                        <div className="help-cat-footer">
                          <span>Explore guides</span>
                          <Icon name="chevronRight" size={14} />
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>

                {/* Popular Guides & In-App Tours */}
                <section className="help-popular-section">
                  <div className="help-section-header">
                    <h2>Featured guides</h2>
                  </div>

                  <div className="help-popular-grid">
                    {popularArticles.map(art => (
                      <Card key={art.slug} className="help-popular-card">
                        <div className="help-popular-head">
                          <Badge variant="outline">{art.appId ? art.appId.toUpperCase() : art.category}</Badge>
                          
                        </div>
                        <h3 className="help-popular-title">
                          <Link to={`/help/article/${art.slug}`}>{art.title}</Link>
                        </h3>
                        <p className="help-popular-snippet">{art.summary}</p>
                        <div className="help-popular-footer">
                          <Link to={`/help/article/${art.slug}`} className="help-read-link">
                            Read guide <Icon name="arrowRight" size={13} />
                          </Link>
                          {art.tourId && (
                            <Button size="sm" variant="outline"
                              type="button"
                              onClick={() => {
                                if (art.tourId) startTour(art.tourId);
                              }}
                              
                            >
                              Start tour
                            </Button>
                          )}
                        </div>
                      </Card>
                    ))}
                  </div>
                </section>

                {/* Escalation to Support */}
                <section className="help-support-bar">
                  <div className="help-support-info">
                    <Icon name="headphones" size={24} />
                    <div>
                      <h4>Can&rsquo;t find what you need?</h4>
                      <p>Our technical team and freight compliance specialists are available to assist.</p>
                    </div>
                  </div>
                  <Button asChild variant="outline">
                    <Link to="/support/tickets">Open a ticket</Link>
                  </Button>
                </section>
              </>
            )}

            <PageFooter />
          </main>
        </div>
      </div>
    </div>
  );
}
