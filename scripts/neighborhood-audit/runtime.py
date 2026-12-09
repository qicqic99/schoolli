"""Optional host measurements; availability never gates geometry verification."""
import sys

try:
    import resource
except ImportError:
    resource = None


def memory_measurement(include_children=False):
    if resource is None:
        return {'peak_rss_kib': None, 'peak_rss_status': 'unsupported'}
    scopes = [resource.RUSAGE_SELF]
    if include_children:
        scopes.append(resource.RUSAGE_CHILDREN)
    maximum = max(resource.getrusage(scope).ru_maxrss for scope in scopes)
    # macOS reports bytes; Linux and the other supported resource hosts report KiB.
    if sys.platform == 'darwin':
        maximum /= 1024
    return {'peak_rss_kib': maximum, 'peak_rss_status': 'measured'}
