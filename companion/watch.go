package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/fsnotify/fsnotify"
)

// Watch directories, never individual file handles. Atomic replacements and
// deleted/recreated roots must remain observable through their parents.
type treeWatch struct {
	*fsnotify.Watcher
	p plan
}

func newWatch(p plan) (*treeWatch, error) {
	raw, err := fsnotify.NewWatcher()
	if err != nil {
		return nil, err
	}
	w := &treeWatch{Watcher: raw, p: p}
	for _, root := range p.Watch {
		if err = w.cover(root); err != nil {
			_ = w.Close()
			return nil, err
		}
	}
	return w, nil
}

func (w *treeWatch) cover(root string) error {
	parent := filepath.Dir(root)
	for {
		info, err := os.Lstat(parent)
		if err == nil {
			if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				return errors.New("invalid watch parent")
			}
			if err = w.Add(parent); err != nil {
				return err
			}
			break
		}
		if !os.IsNotExist(err) || filepath.Dir(parent) == parent {
			return err
		}
		parent = filepath.Dir(parent)
	}
	return w.addTree(root)
}

func (w *treeWatch) addTree(root string) error {
	return filepath.WalkDir(root, func(name string, entry fs.DirEntry, err error) error {
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if !entry.IsDir() {
			return nil
		}
		if slices.Contains(w.p.IgnoreDirs, entry.Name()) || slices.Contains(w.p.IgnorePaths, name) {
			return filepath.SkipDir
		}
		if err = w.Add(name); os.IsNotExist(err) {
			return nil
		}
		return err
	})
}

func below(name, root string) bool {
	rel, err := filepath.Rel(root, name)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func (w *treeWatch) observe(e fsnotify.Event) (bool, error) {
	if e.Op&(fsnotify.Create|fsnotify.Write|fsnotify.Remove|fsnotify.Rename) == 0 {
		return false, nil
	}
	base := filepath.Base(e.Name)
	if slices.Contains(w.p.IgnorePaths, e.Name) {
		return false, nil
	}
	if slices.Contains(w.p.IgnoreDirs, base) || slices.Contains(w.p.IgnoreFiles, base) || strings.HasSuffix(base, ".tmp") || strings.HasSuffix(base, ".log") || strings.HasSuffix(base, ".lock") {
		return false, nil
	}
	changed := false
	for _, root := range w.p.Watch {
		if below(e.Name, root) {
			changed = true
			if e.Has(fsnotify.Create) {
				if dir, err := os.Lstat(e.Name); err == nil && dir.IsDir() {
					if err = w.addTree(e.Name); err != nil {
						return true, err
					}
				} else if err != nil && !os.IsNotExist(err) {
					return true, err
				}
			}
		} else if e.Op&(fsnotify.Create|fsnotify.Remove|fsnotify.Rename) != 0 && below(root, e.Name) {
			// An ancestor was created, renamed or removed. Move coverage
			// down to the closest existing parent of a missing target.
			changed = true
			if err := w.cover(root); err != nil {
				return true, err
			}
		}
	}
	return changed, nil
}
