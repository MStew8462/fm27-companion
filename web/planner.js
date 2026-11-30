/* Suitability scores and best-XI assignment.
   Keep this file in step with backend/planner.py. The integer formula is
   the contract: tests/test_planner.py runs both on the same players. */
(function (root) {
  var BAND_BP = {
    Natural: 1000,
    Accomplished: 940,
    Competent: 820,
    Unconvincing: 660,
    Awkward: 450,
    None: 0,
  };
  var XI = { Natural: 1, Accomplished: 1, Competent: 1 };
  var COVER = { Natural: 1, Accomplished: 1, Competent: 1, Unconvincing: 1 };

  function classify(rating, natural, accomplished) {
    rating = parseInt(rating || 0, 10);
    var band;
    if (natural || rating >= 20) band = "Natural";
    else if (accomplished || rating >= 15) band = "Accomplished";
    else if (rating >= 12) band = "Competent";
    else if (rating >= 8) band = "Unconvincing";
    else if (rating > 1) band = "Awkward";
    else band = "None";
    return {
      band: band,
      bp: BAND_BP[band],
      eligible: !!XI[band],
      cover: !!COVER[band],
      rating: rating,
    };
  }

  function parts(attributes, weights) {
    var num = 0;
    var den = 0;
    var attr;
    for (attr in weights) {
      if (!Object.prototype.hasOwnProperty.call(weights, attr)) continue;
      num += parseInt((attributes && attributes[attr]) || 0, 10) * parseInt(weights[attr], 10);
      den += 20 * parseInt(weights[attr], 10);
    }
    return { num: num, den: den };
  }

  function div(numer, denom) {
    if (denom <= 0) return 0;
    return Math.floor((numer + Math.floor(denom / 2)) / denom);
  }

  function scoreAtPosition(player, role, pos) {
    var natural = (player.natural || []).indexOf(pos) !== -1;
    var accomplished = (player.accomplished || []).indexOf(pos) !== -1;
    var rating = parseInt((player.positions && player.positions[pos]) || 0, 10);
    var fam = classify(rating, natural, accomplished);
    var split = parts(player.attributes || {}, role.weights);
    var attribute = div(split.num * 100, split.den);
    var scored = 0;
    if (fam.band !== "None" && split.den > 0) {
      scored = div(split.num * fam.bp, split.den * 10);
    }
    if (scored < 0) scored = 0;
    if (scored > 100) scored = 100;
    return {
      score: scored,
      band: fam.band,
      attribute: attribute,
      eligible: fam.eligible,
      cover: fam.cover,
      position: pos,
      rating: rating,
    };
  }

  function bestForRole(player, role) {
    var best = null;
    var i;
    for (i = 0; i < role.positions.length; i += 1) {
      var cell = scoreAtPosition(player, role, role.positions[i]);
      if (
        !best ||
        cell.score > best.score ||
        (cell.score === best.score && cell.attribute > best.attribute) ||
        (cell.score === best.score &&
          cell.attribute === best.attribute &&
          cell.rating > best.rating)
      ) {
        best = cell;
      }
    }
    return (
      best || {
        score: 0,
        band: "None",
        attribute: 0,
        eligible: false,
        cover: false,
        position: "",
        rating: 0,
      }
    );
  }

  function poolPlayers(players, includeReserves, includeAway) {
    var picked = [];
    var i;
    for (i = 0; i < players.length; i += 1) {
      var player = players[i];
      if (player.away && !includeAway) continue;
      if ((parseInt(player.team_slot || 0, 10) || 0) !== 0 && !includeReserves) continue;
      picked.push(player);
    }
    return picked;
  }

  function resolveSlots(tactic, formations, rolesById) {
    var formation = null;
    var i;
    for (i = 0; i < formations.length; i += 1) {
      if (formations[i].id === tactic.formation) formation = formations[i];
    }
    if (!formation) formation = formations[0];
    var overrides = (tactic.by_formation || {})[formation.id] || {};
    var slots = [];
    for (i = 0; i < formation.slots.length; i += 1) {
      var slot = formation.slots[i];
      var role = rolesById[overrides[slot.key]] || rolesById[slot.role];
      if (!role || role.positions.indexOf(slot.pos) === -1) role = rolesById[slot.role];
      slots.push({
        key: slot.key,
        pos: slot.pos,
        label: slot.label,
        x: slot.x,
        y: slot.y,
        role: role,
        role_id: role.id,
        role_name: role.name,
      });
    }
    return { formation: formation, slots: slots };
  }

  function cellScore(cell) {
    if (!cell.eligible) return null;
    return cell.score;
  }

  function assign(matrix) {
    var slotCount = matrix.length;
    var playerCount = slotCount && matrix[0] ? matrix[0].length : 0;
    var slotPlayer = [];
    var s;
    var p;
    for (s = 0; s < slotCount; s += 1) slotPlayer.push(null);
    var pairs = [];
    for (s = 0; s < slotCount; s += 1) {
      for (p = 0; p < playerCount; p += 1) {
        var scored = cellScore(matrix[s][p]);
        if (scored === null) continue;
        pairs.push([scored, matrix[s][p].attribute, p, s]);
      }
    }
    pairs.sort(function (a, b) {
      if (a[0] !== b[0]) return b[0] - a[0];
      if (a[1] !== b[1]) return b[1] - a[1];
      if (a[2] !== b[2]) return b[2] - a[2];
      return b[3] - a[3];
    });
    var used = {};
    for (var n = 0; n < pairs.length; n += 1) {
      p = pairs[n][2];
      s = pairs[n][3];
      if (slotPlayer[s] !== null || used[p]) continue;
      slotPlayer[s] = p;
      used[p] = 1;
    }

    function total(current) {
      var running = 0;
      for (var i = 0; i < slotCount; i += 1) {
        if (current[i] === null) continue;
        var value = cellScore(matrix[i][current[i]]);
        if (value === null) return -1e9;
        running += value;
      }
      return running;
    }

    function unused(current) {
      var taken = {};
      var i;
      for (i = 0; i < current.length; i += 1) {
        if (current[i] !== null) taken[current[i]] = 1;
      }
      var free = [];
      for (i = 0; i < playerCount; i += 1) if (!taken[i]) free.push(i);
      return free;
    }

    function bestUnused(current, slotIndex) {
      var bestIndex = null;
      var best = -1;
      var free = unused(current);
      for (var i = 0; i < free.length; i += 1) {
        var value = cellScore(matrix[slotIndex][free[i]]);
        if (value !== null && value > best) {
          best = value;
          bestIndex = free[i];
        }
      }
      return bestIndex;
    }

    var improved = true;
    var passes = 0;
    while (improved && passes < 12) {
      improved = false;
      passes += 1;
      var base = total(slotPlayer);
      for (var source = 0; source < slotCount; source += 1) {
        var mover = slotPlayer[source];
        if (mover === null) continue;
        for (var target = 0; target < slotCount; target += 1) {
          if (target === source) continue;
          if (cellScore(matrix[target][mover]) === null) continue;
          var proposal = slotPlayer.slice();
          var displaced = proposal[target];
          proposal[target] = mover;
          proposal[source] = null;
          if (displaced !== null && cellScore(matrix[source][displaced]) !== null) {
            proposal[source] = displaced;
          } else {
            var refill = bestUnused(proposal, source);
            if (refill !== null) proposal[source] = refill;
          }
          var seen = {};
          var duplicate = false;
          for (var k = 0; k < proposal.length; k += 1) {
            if (proposal[k] === null) continue;
            if (seen[proposal[k]]) duplicate = true;
            seen[proposal[k]] = 1;
          }
          if (duplicate) continue;
          if (total(proposal) > base) {
            slotPlayer = proposal;
            base = total(proposal);
            improved = true;
          }
        }
      }
      for (s = 0; s < slotCount; s += 1) {
        if (slotPlayer[s] !== null) continue;
        var fill = bestUnused(slotPlayer, s);
        if (fill !== null) {
          slotPlayer[s] = fill;
          improved = true;
        }
      }
    }
    return slotPlayer;
  }

  function buildDepth(players, slots) {
    var matrix = [];
    var s;
    var p;
    for (s = 0; s < slots.length; s += 1) {
      var column = [];
      for (p = 0; p < players.length; p += 1) {
        column.push(scoreAtPosition(players[p], slots[s].role, slots[s].pos));
      }
      matrix.push(column);
    }
    var chosen = players.length ? assign(matrix) : slots.map(function () { return null; });
    var xi = {};
    for (s = 0; s < chosen.length; s += 1) {
      if (chosen[s] !== null) xi[players[chosen[s]].uid] = 1;
    }
    var built = [];
    var filledScores = [];
    for (s = 0; s < slots.length; s += 1) {
      var starter = null;
      if (chosen[s] !== null) {
        var cell = matrix[s][chosen[s]];
        var player = players[chosen[s]];
        starter = {
          uid: player.uid,
          name: player.name,
          score: cell.score,
          band: cell.band,
          attribute: cell.attribute,
          ca: player.ca,
        };
        filledScores.push(cell.score);
      }
      var rotation = [];
      for (p = 0; p < players.length; p += 1) {
        var coverCell = matrix[s][p];
        if (!coverCell.cover) continue;
        if (xi[players[p].uid]) continue;
        rotation.push({
          uid: players[p].uid,
          name: players[p].name,
          score: coverCell.score,
          band: coverCell.band,
          attribute: coverCell.attribute,
          ca: players[p].ca,
        });
      }
      rotation.sort(function (a, b) {
        if (a.score !== b.score) return b.score - a.score;
        if (a.attribute !== b.attribute) return b.attribute - a.attribute;
        if ((a.ca || 0) !== (b.ca || 0)) return (b.ca || 0) - (a.ca || 0);
        return (b.uid || 0) - (a.uid || 0);
      });
      rotation = rotation.slice(0, 2);
      var flags = [];
      if (!starter) flags.push("empty");
      else {
        if (starter.band !== "Natural" && starter.band !== "Accomplished") flags.push("familiarity");
        if (starter.score < 70) flags.push("low_score");
      }
      var covered = false;
      for (var r = 0; r < rotation.length; r += 1) if (rotation[r].score >= 62) covered = true;
      if (!covered) flags.push("no_cover");
      built.push({
        key: slots[s].key,
        label: slots[s].label,
        pos: slots[s].pos,
        x: slots[s].x,
        y: slots[s].y,
        role_id: slots[s].role.id,
        role_name: slots[s].role.name,
        starter: starter,
        rotation: rotation,
        flags: flags,
      });
    }
    var bench = [];
    for (p = 0; p < players.length; p += 1) {
      if (!xi[players[p].uid]) bench.push(players[p]);
    }
    bench.sort(function (a, b) {
      if ((a.ca || 0) !== (b.ca || 0)) return (b.ca || 0) - (a.ca || 0);
      return (b.uid || 0) - (a.uid || 0);
    });
    var average = 0;
    if (filledScores.length) {
      var sum = 0;
      for (s = 0; s < filledScores.length; s += 1) sum += filledScores[s];
      average = div(sum, filledScores.length);
    }
    var benchOut = [];
    for (p = 0; p < Math.min(7, bench.length); p += 1) {
      benchOut.push({ uid: bench[p].uid, name: bench[p].name, ca: bench[p].ca });
    }
    return {
      average: average,
      filled: filledScores.length,
      slot_count: slots.length,
      slots: built,
      bench: benchOut,
    };
  }

  var api = {
    classify: classify,
    scoreAtPosition: scoreAtPosition,
    bestForRole: bestForRole,
    poolPlayers: poolPlayers,
    resolveSlots: resolveSlots,
    assign: assign,
    buildDepth: buildDepth,
  };
  root.FM27Planner = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
