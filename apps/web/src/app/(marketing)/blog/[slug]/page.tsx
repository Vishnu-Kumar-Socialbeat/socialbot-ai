import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/marketing/json-ld';
import { POSTS } from '@/content/posts';
import { SITE_URL } from '@/lib/site';

export const dynamicParams = false;
export const generateStaticParams = () => POSTS.map((p) => ({ slug: p.slug }));

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const slug = (await params).slug;
  const post = POSTS.find((x) => x.slug === slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      type: 'article',
      url: `/blog/${post.slug}`,
      title: post.title,
      description: post.description,
      publishedTime: post.date,
    },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  const post = POSTS.find((x) => x.slug === slug);
  if (!post) notFound();
  return (
    <article className="container-x py-16 sm:py-24">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.description,
          datePublished: post.date,
          author: { '@type': 'Organization', name: post.author },
          mainEntityOfPage: `${SITE_URL}/blog/${post.slug}`,
        }}
      />
      <Link href="/blog" className="text-sm text-blue hover:underline">
        ← All posts
      </Link>
      <h1 className="h-display mt-5 max-w-3xl">{post.title}</h1>
      <p className="mt-4 text-sm text-ink-3">
        <time dateTime={post.date}>
          {new Date(post.date).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </time>{' '}
        · {post.author} · {post.readMinutes} min read
      </p>
      <div className="prose-sb mt-10">
        {post.body.map((b, i) =>
          b.h ? (
            <h2 key={i}>{b.h}</h2>
          ) : b.list ? (
            <ul key={i}>
              {b.list.map((li) => (
                <li key={li}>{li}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>{b.p}</p>
          ),
        )}
      </div>
    </article>
  );
}
