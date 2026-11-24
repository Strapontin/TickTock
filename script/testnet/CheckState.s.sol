// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console} from "forge-std/Script.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {TickTockState} from "../../src/base/TickTockState.sol";
import {OrderMath} from "../../src/libraries/OrderMath.sol";
import {TickTockHook} from "../../src/TickTockHook.sol";
import {TestnetBase} from "./TestnetBase.sol";

/// @notice Checks the deployment's pool against the invariant suite's structure checks (docs/SECURITY.md), on live
/// state. Read-only: it sends nothing.
/// - Every live group holds its strategy slot, and each level's liquidity is the sum of its groups' and what its v4
///   position holds.
/// - Absorbed groups point at an older group that is itself live: one hop.
/// - The hook's claims cover every group's pending tokens.
/// - The cursors bracket the price.
/// It also counts crossed levels still waiting for a flip: a keeper health signal, not a failure.
/// @dev forge script script/testnet/CheckState.s.sol --rpc-url unichain_sepolia
contract CheckState is TestnetBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    struct Report {
        uint256 groups;
        uint256 live;
        uint256 absorbed;
        uint256 levels;
        uint256 crossedWaiting;
        uint256 failures;
    }

    struct Sides {
        int24[] ticks;
        uint256[] ask;
        uint256[] bid;
        uint256 count;
    }

    function run() external view returns (Report memory r) {
        Testnet memory t = _load();
        TickTockHook hook = TickTockHook(t.hook);
        IPoolManager manager = IPoolManager(poolManager());
        PoolId poolId = t.key.toId();
        (, int24[] memory spreads) = hook.config();
        uint64 last = hook.lastGroupId();

        (uint160 sqrtPriceX96, int24 tick,,) = manager.getSlot0(poolId);
        (int24 priceLevel, int24 highestCrossedAsk, int24 lowestCrossedBid) = OrderMath.crossings(sqrtPriceX96, tick);

        Sides memory sides = Sides(new int24[](last), new uint256[](last), new uint256[](last), 0);
        uint256 pending0;
        uint256 pending1;
        for (uint64 id = 1; id <= last; ++id) {
            TickTockState.Group memory g = hook.getGroup(id);
            if (PoolId.unwrap(g.poolId) != PoolId.unwrap(poolId)) continue;
            ++r.groups;
            pending0 += g.pending0;
            pending1 += g.pending1;

            if (g.mergedInto != 0) {
                ++r.absorbed;
                _check(r, g.mergedInto < id, "an absorbed group's survivor is older", id);
                _check(r, hook.getGroup(g.mergedInto).mergedInto == 0, "a survivor is live: one hop", id);
                continue;
            }
            if (g.totalShares == 0) continue;
            ++r.live;

            int24 level = g.isBid ? g.sellLevel - spreads[g.spreadIndex] : g.sellLevel;
            _check(r, hook.slotGroup(poolId, level, g.isBid, g.spreadIndex) == id, "a live group holds its slot", id);
            uint256 i = _indexOf(sides, level);
            if (g.isBid) sides.bid[i] += g.liquidity;
            else sides.ask[i] += g.liquidity;
            if (g.isBid ? level >= lowestCrossedBid : level <= highestCrossedAsk) ++r.crossedWaiting;
        }

        r.levels = sides.count;
        for (uint256 i = 0; i < sides.count; ++i) {
            int24 level = sides.ticks[i];
            TickTockState.Level memory l = hook.getLevel(poolId, level);
            _check(r, l.askLiquidity == sides.ask[i], "a level's asks are its groups'", uint256(int256(level)));
            _check(r, l.bidLiquidity == sides.bid[i], "a level's bids are its groups'", uint256(int256(level)));
            (uint128 position,,) = manager.getPositionInfo(poolId, address(hook), level, level + 1, bytes32(0));
            _check(
                r,
                position == uint256(l.askLiquidity) + l.bidLiquidity,
                "a level's v4 position holds its liquidity",
                uint256(int256(level))
            );
        }

        _check(r, manager.balanceOf(t.hook, t.key.currency0.toId()) >= pending0, "claims cover pending token0", 0);
        _check(r, manager.balanceOf(t.hook, t.key.currency1.toId()) >= pending1, "claims cover pending token1", 0);
        TickTockState.PoolState memory p = hook.getPool(poolId);
        _check(r, p.askCursor <= priceLevel && priceLevel <= p.bidCursor, "the cursors bracket the price", 0);

        console.log("groups:", r.groups);
        console.log("  live:", r.live);
        console.log("  absorbed:", r.absorbed);
        console.log("levels with orders:", r.levels);
        console.log("live groups on crossed levels, waiting for a flip:", r.crossedWaiting);
        console.log("price tick:", vm.toString(tick));
        require(r.failures == 0, string.concat("CheckState: ", vm.toString(r.failures), " failures"));
        console.log("all checks passed");
    }

    function _check(Report memory r, bool ok, string memory what, uint256 id) internal pure {
        if (ok) return;
        ++r.failures;
        console.log("FAILED:", what, id);
    }

    function _indexOf(Sides memory sides, int24 level) internal pure returns (uint256 i) {
        for (; i < sides.count; ++i) {
            if (sides.ticks[i] == level) return i;
        }
        sides.ticks[sides.count++] = level;
    }
}
