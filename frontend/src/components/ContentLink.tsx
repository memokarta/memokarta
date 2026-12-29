import type { ComponentProps } from 'react'
import { Link, matchPath } from 'react-router'

const appRoutes = ['/', '/b/:id', '/share/:token/:id?', '/invite/:invitation', '/admin']

type Props = Omit<ComponentProps<'a'>, 'target' | 'rel'> & { href: string }

export function ContentLink({ href, ...props }: Props) {
  const url = typeof window !== 'undefined' && URL.canParse(href, window.location.href)
    ? new URL(href, window.location.href)
    : undefined

  if (
    url &&
    url.origin === window.location.origin &&
    appRoutes.some((route) => matchPath(route, url.pathname))
  ) {
    return (
      <Link
        {...props}
        to={{ pathname: url.pathname, search: url.search, hash: url.hash }}
      />
    )
  }

  return <a {...props} href={href} target="_blank" rel="noopener noreferrer" />
}
