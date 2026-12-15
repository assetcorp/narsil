package engine

import (
	"context"
	"io"

	"github.com/assetcorp/narsil/packages/go/engine/internal/memory"
	"github.com/assetcorp/narsil/packages/go/engine/internal/narsilerr"
	"github.com/assetcorp/narsil/packages/go/engine/internal/persist"
)

func (n *Narsil) Restore(ctx context.Context, indexName string, source io.Reader) error {
	leave, err := n.enter()
	if err != nil {
		return err
	}
	defer leave()
	if err := validateIndexName(indexName); err != nil {
		return err
	}
	defer n.emitWrite(indexName)
	unlock := n.names.lock(indexName)
	defer unlock()
	var created *indexEntry
	sink := n.newHistorySink(indexName)
	hooks := persist.RestoreHooks{
		Create: func(ctx context.Context, restoring persist.Restoring) (*persist.Handle, error) {
			stored := storedFromConfiguration(restoring.Configuration)
			stored.partitions = restoring.PartitionCount
			entry, err := n.entryFromStored(indexName, stored)
			if err != nil {
				return nil, err
			}
			created = entry
			n.inheritSync(entry)
			return sink.adopt(entry)
		},
		History: sink.open,
	}
	slot, previous := n.slotOf(indexName)
	replaces := previous != nil
	hooks.Admit = func(_ context.Context, restoring persist.Restoring) error {
		return memory.RequireRestoreMemory(indexName, restoreSizeOf(restoring, n.manager != nil), replaces)
	}
	if replaces {
		endRestore := previous.beginRestore()
		defer endRestore()
	}
	swapping := false
	hooks.Swap = func(context.Context) error {
		if replaces && !swapping {
			previous.useMu.Lock()
			swapping = true
		}
		return nil
	}
	defer func() {
		if swapping {
			previous.useMu.Unlock()
		}
	}()
	var durable *persist.Durable
	var installed persist.HistorySink
	if n.manager != nil {
		durable, installed, err = n.manager.RestoreArchive(ctx, indexName, source, hooks)
	} else {
		_, installed, err = persist.RestoreArchive(ctx, indexName, source, hooks)
	}
	if err != nil {
		if created != nil {
			created.dispose()
		}
		return err
	}
	if created == nil {
		return narsilerr.New(narsilerr.CodePersistenceLoadFailed, "Invalid snapshot archive: it holds no index", nil)
	}
	created.durable = durable
	if installed != nil {
		if err := installed.Install(ctx); err != nil {
			created.dispose()
			return err
		}
	}
	if err := hooks.Swap(ctx); err != nil {
		created.dispose()
		return err
	}
	if replaces {
		previous.retired = true
	}
	n.install(created)
	if swapping {
		previous.useMu.Unlock()
		swapping = false
	}
	if replaces {
		previous.dispose()
		previous.sync.changed.Notify()
	}
	if slot == nil {
		n.enforceOpenLimits(ctx, indexName)
	}
	n.afterSuggestionsRestore(ctx, sink, created)
	n.afterWrite(created)
	return n.releaseInheritedSync(ctx, created)
}

func (n *Narsil) Checkpoint(ctx context.Context, indexName string) error {
	entry, release, err := n.acquire(indexName)
	if err != nil {
		return err
	}
	defer release()
	if entry.durable == nil {
		return ctx.Err()
	}
	return entry.durable.Checkpoint(ctx)
}

func (n *Narsil) Clear(ctx context.Context, indexName string) error {
	entry, release, err := n.acquire(indexName)
	if err != nil {
		return err
	}
	defer release()
	releaseSync, err := n.holdRenewedSyncEpoch(ctx, entry)
	if err != nil {
		return err
	}
	defer releaseSync()
	defer n.emitWrite(indexName)
	entry.lockWrites()
	defer entry.writeMu.Unlock()
	if err := entry.noteCleared(); err != nil {
		return err
	}
	if err := entry.index().Clear(entry.handle.NamedVectorFields()); err != nil {
		return err
	}
	n.memory.memoryReleased()
	entry.watermarkLatched = 0
	if entry.durable == nil {
		return nil
	}
	return entry.durable.CheckpointFromMemory(ctx)
}
